#!/usr/bin/env python3
"""OBS-01 source census, detached oracle and optional sanitized receipt binding."""

import argparse
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

BASE = '61c119ecd0908ac6648e04bb429c3eeb746f8be4'
FOLLOWUP = 'ea2c6635668dbc78d2fbb255db80419a9673adf5'
PIN = '278f882b9920b131201da613e15b3d81b4fcacc6'
TREE = '6a5d13e489a2913845b10c81d441cd5b40f28997'
BUILD = '0457d2fc82b436af2dece64988007d62960170d3e15e4376eb0f3a7a8dd7d782'
WITNESS_DIGEST = '9edd05ad4229f79c2f2cf25e818d8be43a1a91d9ff1255d09a71040f28e1fcfd'
SCOPE = ('src', 'public/data', 'package.json', 'package-lock.json')
GAMES = 'src/components/games'
REPO_LINK = '../../../'  # Publication location: docs/agents/observatory/
CARRY_FORWARD = {
    'src/components/games/primitives/BetPanel.diceAutoJoin.test.js',
    'src/main.jsx',
    'src/sportsbook/components/FeedStatus.jsx',
    'src/sportsbook/qa042NativeProbe.mjs',
    'src/sportsbook/sportsbookFeedLayout.render.test.jsx',
    'src/styles/sportsbook.css',
    'src/styles/sportsbookFeed.contract.test.js',
}


class GateFailure(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise GateFailure(message)


def equal(actual, expected, name):
    require(actual == expected, f'{name}: expected {expected!r}, got {actual!r}')


def unique(pairs, name):
    result = {}
    for key, value in pairs:
        require(key not in result, f'{name}: duplicate {key}')
        result[key] = value
    return result


def one(pattern, text, name):
    matches = re.findall(pattern, text, re.M)
    equal(len(matches), 1, name)
    return matches[0]


def block(text, start, end):
    # This is a shape check for literal declarations on the pinned tree, not a JS parser.
    return one(re.escape(start) + r'\n(?s:(.*?))^' + re.escape(end), text, start)


def git(repo, *args):
    return subprocess.run(['git', '-C', str(repo), *args], check=True,
                          text=True, stdout=subprocess.PIPE).stdout.strip()


def source_scope(repo):
    equal(git(repo, 'rev-parse', PIN + '^{tree}'), TREE, 'candidate tree')
    args = ('diff', '--no-ext-diff', '--no-renames', '--name-only')
    equal(git(repo, *args, PIN, '--', *SCOPE), '', 'source/lockfile drift from candidate')
    equal(git(repo, 'ls-files', '--others', '--exclude-standard', '--', *SCOPE), '',
          'untracked source drift')
    equal(set(git(repo, *args, BASE, PIN, '--', 'src', 'public/data').splitlines()),
          CARRY_FORWARD, 'checkpoint carry-forward files')
    equal(git(repo, *args, FOLLOWUP, PIN, '--', 'src', 'public/data'), 'src/main.jsx',
          'follow-up carry-forward files')


def verify_inventory(repo, doc):
    def source(path):
        return (repo / path).read_text(encoding='utf-8')

    app = source('src/App.jsx')
    slot_routes = source('src/data/slotRoutes.js')
    catalog = source('src/data/casinoCatalog.js')
    defs = source('src/data/gameDefinitions.js')
    lazy = unique(re.findall(r"^const (\w+) = lazy\(\(\) => import\('\./([^']+)'\)\)", app, re.M),
                  'lazy component imports')
    direct = unique(re.findall(
        r'<Route path="([^"*]+)" element=\{lazied\(<(\w+Game|SportsPage)\b', app), 'direct games')
    equal(len(direct), 38, 'direct playable bindings')
    equal({path for path in direct if ':' in path}, {'sportsbook/:viewOrSport'}, 'parameter bindings')
    templates = unique(re.findall(r"\{ id: '([^']+)', path: '(/[^']+)' \}", slot_routes), 'templates')
    aliases = unique(re.findall(r"\{ path: '(/[^']+)', target: '(/[^']+)' \}", slot_routes), 'slot aliases')
    equal(len(templates), 20, 'slot template routes')
    equal(len(set(templates.values())), 20, 'distinct slot paths')
    equal(len(aliases), 7, 'slot redirects')
    require(set(aliases.values()) <= set(templates.values()), 'slot alias target outside templates')
    redirects = re.findall(r'<Route path="([^"]+)" element=\{<(?:Navigate |SportsLegacyRedirect\b)', app)
    equal(len(set(redirects)), 10, 'direct redirects')
    for path in ('sports', 'sports/:viewOrSport'):
        require(path in redirects, 'legacy Sportsbook binding missing')
    require('SLOT_TEMPLATE_ROUTES.map' in app and 'initialTemplateId={route.id}' in app
            and 'SLOT_TEMPLATE_ROUTE_ALIASES.map' in app and '<Navigate to={route.target}' in app,
            'slot route expansion changed')
    leaves = len(re.findall(r'<Route\b', app)) - 2 - 1 + len(templates) + len(aliases)
    equal((leaves, leaves + 1, len(redirects) + len(aliases), len(direct) + len(templates)),
          (91, 92, 17, 58), 'expanded leaves, declarations, redirects, playable')
    fixed = {'/' + path for path in direct if ':' not in path} | set(templates.values())
    equal(len(fixed), 57, 'fixed playable URLs')
    require(not fixed & (set(aliases) | {'/' + path for path in redirects}), 'redirect counted as game')

    raw = unique(re.findall(r"^        id: '([^']+)',\n[^\n]+\n        path: '(/[^']+)'", defs, re.M),
                 'raw game definitions')
    browse_slots = unique(re.findall(r"\{ id: '([^']+)', name: '[^']+', path: slotPath\('([^']+)'\)",
                                     catalog), 'slot browse entries')
    equal(browse_slots, {key: key for key in templates}, 'browse template bindings')
    equal((len(raw), len(raw.keys() & templates.keys())), (51, 15), 'browse overlap')
    sport = one(r"export const sportsbookDefinition = \{[^}]*?path: '(/[^']+)'", defs, 'Sportsbook browse path')
    require('gameDefinitions.filter(game => !slotCatalogIds.has(game.id))' in catalog
            and '...slotCatalog,' in catalog and '    sportsbookDefinition,' in catalog,
            'catalogue composition changed')
    browse = [path for key, path in raw.items() if key not in templates] + list(templates.values()) + [sport]
    equal(len(browse), 57, 'browse entries')
    equal(set(browse), fixed, 'browse/route set')

    rows = [line.split('|')[1:-1] for line in doc.splitlines() if line.startswith('| `/')]
    matrix = unique(((cells[0].strip().strip('`'), [cell.strip() for cell in cells[1:]]) for cells in rows),
                    'documented playable rows')
    equal(set(matrix), fixed | {'/sportsbook/:viewOrSport'}, 'documented route set')
    for path, component in direct.items():
        expected = {'sportsbook': 'src/sportsbook/SportsbookShell.jsx',
                    'sportsbook/:viewOrSport': 'src/sportsbook/sportsbookRoutes.js'}.get(path)
        if expected is None:
            expected = 'src/' + lazy[component] + '.jsx'
        detail, seam, coverage = matrix['/' + path]
        require(f']({REPO_LINK}{expected})' in detail and seam
                and re.match(r'^(?:L|P|S|U)(?:/[A-Za-z]+)?: ', coverage),
                f'writer/variant/seam/disposition missing for /{path}')
    for target in set(re.findall(r'\]\(' + re.escape(REPO_LINK) + r'([^#)]+)(?:#[^)]*)?\)', doc)):
        require((repo / target).is_file(), f'broken source link: {target}')
    require('](../../src/' not in doc, 'source link uses obsolete document depth')

    factory = source(f'{GAMES}/slots/slotFactory.js')
    all_configs = block(factory, 'export const SLOT_TEMPLATES = [', ']')
    configs = list(re.finditer(r"^        id: '([^']+)',", all_configs, re.M))
    configuration_ids = [match[1] for match in configs]
    equal(len(configuration_ids), 20, 'slot configurations')
    equal(set(configuration_ids), set(templates), 'slot config/route set')
    free_total = buy_total = buy_titles = 0
    for index, match in enumerate(configs):
        name = match[1]
        end = configs[index + 1].start() if index + 1 < len(configs) else len(all_configs)
        config = all_configs[match.end():end]
        free = bool(re.search(r'^            scatter: .*awardFreeSpins: [1-9]', config, re.M))
        can_buy = one(r'controls: \{ buyBonus: (true|false), turbo: true, auto: true \}', config, name) == 'true'
        tiers = [(tier, int(cost)) for tier, cost in re.findall(
            r"\{ id: '([^']+)', label: '[^']+', costMultiplier: (\d+),", config)] if can_buy else []
        require(bool(tiers) == can_buy, f'{name}: buy eligibility without explicit tiers')
        unique(tiers, name + ' tier IDs')
        documented_free, documented_tiers, feature = matrix[templates[name]]
        equal(documented_free, 'yes' if free else 'no', name + ' free mode')
        equal(documented_tiers, ', '.join(f'{tier}:{cost}' for tier, cost in tiers) if tiers else '—',
              name + ' buy tiers')
        require(bool(feature), name + ' feature description missing')
        free_total += free
        buy_total += len(tiers)
        buy_titles += can_buy
    equal((free_total, buy_total, buy_titles, len(configs) + free_total + buy_total),
          (17, 30, 14, 67), 'slot mode cells')

    manifest = json.loads(source('public/data/cs-cases.json'))
    families = {'Case': 'weapon', 'Souvenir': 'souvenir', 'Souvenir Highlight': 'souvenir',
                'Sticker Capsule': 'stickers', 'Autograph Capsule': 'autographs', 'Music Kit Box': 'music'}
    manifest_ids = unique(((row['id'], families[row['type']]) for row in manifest), 'manifest IDs')
    require(all(row['name'] and row['items'] for row in manifest), 'incomplete Case entry')
    equal(Counter(manifest_ids.values()), {'weapon': 24, 'souvenir': 14, 'stickers': 7, 'autographs': 9, 'music': 6},
          'runtime Case family counts')
    equal(len({row['type'] for row in manifest}), 6, 'raw Case types')
    qty = one(r'^const ROW_OPTIONS = \[(\d+(?:, \d+)+)\]', source(f'{GAMES}/cases/CasesGame.jsx'), 'Case selector')
    equal(qty, '1, 3, 5, 10', 'Case quantity values')
    documented_ids = []
    for family, quantity, ids in re.findall(r'^\| (weapon|souvenir|stickers|autographs|music) \| ([0-9/]+) \| ([^|]+) \|$', doc, re.M):
        equal(quantity, qty.replace(', ', '/'), family + ' quantity coverage')
        documented_ids.extend((case_id, family) for case_id in ids.strip().split(', '))
    equal(unique(documented_ids, 'documented Case IDs'), manifest_ids, 'Case ID/family/quantity coverage')
    equal((len(manifest_ids), len(manifest_ids) * len(qty.split(', '))), (60, 240), 'Case design cells')

    plinko = source(f'{GAMES}/plinko/PlinkoGame.jsx')
    rows = one(r'^const ROW_OPTIONS = \[([^\]]+)\]', plinko, 'Plinko rows').split(', ')
    risks = one(r'^const RISK_OPTIONS = \[([^\]]+)\]', plinko, 'Plinko risks').split(', ')
    balls = re.findall(r"^    \w+:\s*\{ id: '[^']+',\s*name: '[^']+'.*\bcost: (\d+)\s*,\s*bonus: (\d+)", plinko, re.M)
    equal((rows, risks, balls), (['8', '10', '12', '14', '16'], ["'low'", "'medium'", "'high'"],
                                 [(n, n) for n in ('1', '2', '3', '5', '10', '20')]), 'Plinko settings')
    blackjack = source(f'{GAMES}/blackjack/BlackjackGame.jsx')
    decks = one(r'\{\[(\d+(?:, \d+)+)\]\.map\(n =>', blackjack, 'Blackjack decks').split(', ')
    equal((decks, set(re.findall(r'setHitsSoft17\((true|false)\)', blackjack))),
          (['1', '2', '4', '6', '8'], {'true', 'false'}), 'Blackjack rule settings')
    buy_ins = one(r'^const BUY_INS = \[([^\]]+)\]', source(f'{GAMES}/poker/PokerGame.jsx'), 'Poker buy-ins')
    equal(buy_ins, '1000, 5000, 25000, 100000, 500000', 'Poker buy-in presets')
    sports = source('src/sportsbook/sportsbookData.js')
    sport_ids = re.findall(r"^    \{ id: '([^']+)'", block(sports, 'export const SPORTS = [', ']'), re.M)
    listed = one(r'^Sportsbook sport slugs[^\n]+: (.+?)\. See ', doc, 'documented sport slugs')
    equal((re.findall(r'`([^`]+)`', listed), len(sport_ids), len(set(sport_ids))), (sport_ids, 17, 17), 'sport views')
    modes = source('src/sportsbook/sportsbookMath.js')
    mode_ids = re.findall(r"^    [A-Z_0-9]+: '([^']+)'", block(modes, 'export const BET_MODES = {', '}'), re.M)
    equal(mode_ids, ['singles', 'multi', 'system-2'], 'ticket modes')
    views = source('src/sportsbook/sportsbookRoutes.js')
    view_paths = re.findall(r"'/sportsbook/([^']+)'", block(views, 'const VIEW_PATHS = {', '}'))
    equal(view_paths, ['live', 'starting', 'all', 'my-bets'], 'non-home view paths')

    result_contract = source('src/authority/resultContract.js')
    kinds = re.findall(r"^    '([^']+)'", block(result_contract, 'export const RESULT_KINDS = Object.freeze([', '])'), re.M)
    milestones = one(r'^export const COMMIT_MILESTONES = Object.freeze\(\[([^\]]+)\]\)', result_contract, 'milestones')
    expected_kinds = ['committed', 'rejected', 'not-admitted', 'aborted', 'unknown', 'superseded']
    expected_milestones = ['stage', 'accepted-start', 'settled-result', 'command-final']
    equal(kinds, expected_kinds, 'authority result kinds')
    equal(re.findall(r"'([^']+)'", milestones), expected_milestones, 'authority milestones')
    require(any('Result contract]' in line and all(f'`{kind}`' in line for kind in expected_kinds)
                and all(f'**{milestone}**' in line for milestone in expected_milestones)
                for line in doc.splitlines()), 'documented authority contract coverage')


# Literals adapted from BJ-TRACE-001..007, BJ-RESET-001..002, BJ-EPOCH-001 and
# ENV-NEG-011..018/ENV-PARITY-001..003. Never derive a reference from app code.
E1 = ('e1', 0)
E2 = ('e2', 0)
RESET = ('e1', 1)
MAIN = ('main-1', 'r1', 'debit', -1000)
SIDE = ('insurance-1', 'r1', 'debit', -500)
RETURN = ('terminal-1', 'r1', 'credit', 1500)
INSURED = (MAIN, SIDE, RETURN)
INSURED_FINAL = ((E1, 'r1', 1500, 1500, 0),)
DUE_FIRST_FINAL = ((E1, 'r1', 1000, 0, -1000),)


def rows(scope, *effects):
    return tuple((scope, seq, *effect) for seq, effect in enumerate(effects, 1))


def safe_cents(value):
    return type(value) is int and abs(value) <= 2**53 - 1


def ledger(scope, opening, effects, terminals):
    """Reconcile independently tagged records; zero gross alone is not settlement."""
    require(safe_cents(opening) and opening >= 0, 'opening must be present and safe')
    accepted, gross, ids = Counter(), Counter(), set()
    closing = opening
    for expected_seq, (domain, seq, op, obligation, kind, cents) in enumerate(effects, 1):
        require(domain == scope, 'cross epoch/reset')
        require(seq == expected_seq, 'effect order')
        require(op not in ids, 'duplicate or conflicting effect')
        ids.add(op)
        require(safe_cents(cents), 'unsafe cents')
        if kind == 'debit' and cents < 0 and obligation:
            require(obligation not in gross, 'debit after credit')
            accepted[obligation] -= cents
        elif kind == 'credit' and cents > 0:
            require(obligation in accepted, 'credit without accepted obligation')
            gross[obligation] += cents
        else:
            require(kind == 'grant' and cents > 0 and obligation is None, 'unexpected effect kind/sign')
        closing += cents
        require(safe_cents(closing) and closing >= 0, 'unsafe balance')

    def terminal_pairs():
        for domain, key, stake, returned, net in terminals:
            require(domain == scope, f'terminal cross epoch/reset: {domain!r} != {scope!r}')
            yield key, (stake, returned, net)

    finals = unique(terminal_pairs(), 'terminal')
    for key, (stake, returned, net) in finals.items():
        require(all(map(safe_cents, (stake, returned, net))), 'unsafe terminal')
        require(key in accepted and (stake, returned, net) == (accepted[key], gross[key], gross[key] - accepted[key]),
                'terminal/effect mismatch')
    require(set(gross) <= set(finals), 'credit without terminal')
    accepted_stake = sum(accepted.values())
    settled_stake = sum(accepted[key] for key in finals)
    settled_gross = sum(gross.values())
    require(all(map(safe_cents, (accepted_stake, settled_stake, settled_gross))), 'unsafe cut totals')
    return (closing, len(accepted), len(finals), accepted_stake, settled_stake,
            settled_gross, accepted_stake - settled_stake, settled_gross - settled_stake)


def trace_differences(actual, expected):
    # Compare the supplied sequences, not sorted rows or computed closing balance.
    if type(actual) is not tuple or len(actual) != len(expected) or type(actual[1]) is not bool:
        return {'shape'}
    return {name for name, got, want in zip(('effects', 'insurance', 'terminal'), actual, expected) if got != want}


def require_rejection(call, match):
    try:
        call()
    except GateFailure as error:
        require(match in str(error), f'wanted {match}, rejected for {error}')
    else:
        raise GateFailure(f'negative admitted: {match}')


def verify_accounting():
    insured_reference = (INSURED, True, INSURED_FINAL)
    due_reference = ((MAIN,), False, DUE_FIRST_FINAL)
    equal(ledger(E1, 10000, rows(E1, *INSURED), INSURED_FINAL), (10000, 1, 1, 1500, 1500, 1500, 0, 0), 'insurance-first')
    equal(ledger(E1, 10000, rows(E1, MAIN), DUE_FIRST_FINAL), (9000, 1, 1, 1000, 1000, 0, 0, -1000), 'due-first')
    equal(ledger(E1, 10000, rows(E1, MAIN), ()), (9000, 1, 0, 1000, 0, 0, 1000, 0), 'same-close pending')
    wrong = (MAIN, ('terminal-1', 'r1', 'credit', 1000))
    wrong_final = ((E1, 'r1', 1000, 1000, 0),)
    equal(ledger(E1, 10000, rows(E1, *wrong), wrong_final)[0], 10000, 'wrong trace also closes at opening')
    for name, actual, reference, rejected in (
        ('BJ-TRACE-002', (wrong, False, wrong_final), insured_reference, {'effects', 'insurance', 'terminal'}),
        ('BJ-TRACE-003', (INSURED, True, ()), insured_reference, {'terminal'}),
        ('BJ-TRACE-004', (INSURED, True, INSURED_FINAL * 2), insured_reference, {'terminal'}),
        ('BJ-TRACE-005', ((SIDE, MAIN, RETURN), True, INSURED_FINAL), insured_reference, {'effects'}),
        ('BJ-TRACE-006', (INSURED, False, INSURED_FINAL), insured_reference, {'insurance'}),
        ('false push', ((MAIN,), False, ((E1, 'r1', 1000, 0, 0),)), due_reference, {'terminal'}),
        ('pending as settled', ((MAIN,), False, ()), due_reference, {'terminal'}),
        ('missing terminal field', ((MAIN,), False), due_reference, {'shape'}),
        ('numeric side flag', ((MAIN,), 0, DUE_FIRST_FINAL), due_reference, {'shape'}),
    ):
        equal(trace_differences(actual, reference), rejected, name)

    grant_win_slice = rows(E1, ('grant-1', None, 'grant', 1000), ('main-1', 'r1', 'debit', -3200),
                           ('terminal-1', 'r1', 'credit', 6000))
    grant_win_final = ((E1, 'r1', 3200, 6000, 2800),)
    equal(ledger(E1, 10000, grant_win_slice, grant_win_final),
          (13800, 1, 1, 3200, 3200, 6000, 0, 2800), 'retained e1 grant/win slice')
    # A new synthetic open stake appended to the retained slice, not the historical e1 cut.
    open_stake = (E1, 4, 'open-1', 'r-open', 'debit', -800)
    equal(ledger(E1, 10000, (*grant_win_slice, open_stake), grant_win_final),
          (13000, 2, 1, 4000, 3200, 6000, 800, 2800), 'accepted/open versus settled cut')
    # Reset marker isn't a delta. Pre-reset retained facts do not become new-generation events.
    equal(ledger(RESET, 1000, (), ()), (1000, 0, 0, 0, 0, 0, 0, 0), 'separate reset opening')
    e2 = rows(E2, ('e2-main', 'r2', 'debit', -125), ('e2-terminal', 'r2', 'credit', 275))
    equal(ledger(E2, 5000, e2, ((E2, 'r2', 125, 275, 150),)), (5150, 1, 1, 125, 125, 275, 0, 150), 'e2')
    require_rejection(lambda: ledger(E2, 5000, grant_win_slice, ()), 'cross epoch/reset')
    require_rejection(lambda: ledger(RESET, 1000, grant_win_slice, ()), 'cross epoch/reset')
    # The prior no-return terminal matches ID, stake, gross and net; only provenance disqualifies it.
    for current_scope in (E2, RESET):
        current_debit = rows(current_scope, MAIN)
        equal(ledger(current_scope, 10000, current_debit, ()),
              (9000, 1, 0, 1000, 0, 0, 1000, 0), f'open debit in {current_scope!r}')
        require_rejection(lambda: ledger(current_scope, 10000, current_debit, DUE_FIRST_FINAL),
                          f'terminal cross epoch/reset: {E1!r} != {current_scope!r}')
    require_rejection(lambda: ledger(E1, None, (), ()), 'opening must be present')
    require_rejection(lambda: ledger(E1, 10000, rows(E1, MAIN, MAIN), ()), 'duplicate or conflicting effect')
    require_rejection(lambda: ledger(E1, 10000, rows(E1, *INSURED), ()), 'credit without terminal')
    require_rejection(lambda: ledger(E1, 10000, rows(E1, *INSURED), INSURED_FINAL * 2), 'duplicate r1')
    require_rejection(lambda: ledger(E1, 10000, tuple(reversed(rows(E1, *INSURED))), INSURED_FINAL), 'effect order')
    require_rejection(lambda: ledger(E1, 10000, rows(E1, ('huge', 'r1', 'debit', -(2**53))), ()), 'unsafe cents')


def verify_identity_and_faults():
    # These are detached observation predicates, not a legacy adapter or recovery command.
    # When no explicit shared ID survives, amounts/timestamps/row order are irrelevant.
    def relation(authority_id, wallet_id, summary_id):
        return 'matched' if authority_id and authority_id == wallet_id == summary_id else 'unknown'

    equal(relation('synthetic-operation', 'synthetic-operation', 'synthetic-operation'), 'matched', 'shared ID control')
    for candidates in [('W-a', 'W-b'), ('W-b', 'W-a'), ('W-a',)]:
        equal([relation(None, wallet, 'S-1') for wallet in candidates], ['unknown'] * len(candidates),
              'no timestamp/single-survivor join')

    def require_supported(state, amount):
        require(state == 'retained' and safe_cents(amount), 'not a numeric fact')
        return amount

    equal(require_supported('retained', 0), 0, 'observed zero control')
    for state in ('missing', 'corrupt', 'stale', 'unsupported', 'unavailable', 'projection-failed', 'quota-refusal'):
        require_rejection(lambda: require_supported(state, 0), 'not a numeric fact')

    def failed_cut(*, quota_refusal=False, tx_abort=False, accepted=None, final_present=None):
        # Detached evidence classification: acceptance means independent readback,
        # not a successful UI callback. None means the corresponding fact is unknown.
        if accepted is False and final_present is False:
            if tx_abort:
                return 'observed-abort'
            if quota_refusal:
                return 'quota-refusal'
        if accepted is True and final_present is False and not tx_abort:
            return 'accepted-history-incomplete'
        return 'unknown'

    equal(failed_cut(quota_refusal=True, accepted=False, final_present=False),
          'quota-refusal', 'BJ-FAULT-003: refusal is not a known abort')
    equal(failed_cut(quota_refusal=True, tx_abort=True, accepted=False, final_present=False),
          'observed-abort', 'observed abort and unchanged retained facts')
    equal(failed_cut(accepted=True, final_present=False),
          'accepted-history-incomplete', 'retained acceptance is not a refusal or a terminal')
    equal(failed_cut(quota_refusal=True), 'unknown', 'error without readback')
    equal(failed_cut(tx_abort=True, accepted=True, final_present=False), 'unknown', 'conflicting provenance')

    def replay_effect(previous, incoming):
        require(previous[:3] == incoming[:3], 'different operation')
        require(previous == incoming, 'conflicting replay')
        return 0

    first = rows(E1, MAIN)[0]
    equal(replay_effect(first, first), 0, 'exact delivery replay adds no effect')
    require_rejection(lambda: replay_effect(first, (*first[:-1], -999)), 'conflicting replay')


FOOTPRINT = ('storageWrites', 'idbCreates', 'idbUpgrades', 'idbWrites', 'rngCalls', 'networkRequests')
CONTROL = {
    'opening': 10000,
    'closing': 10000,
    'effects': rows(E1, *INSURED),
    'terminals': INSURED_FINAL,
    'transitions': ((1, 'accepted-start', 'r1'), (3, 'settled-result', 'r1')),
    'draws': ((1, 'public-outcome-a', 'blackjack', 7), (2, 'public-outcome-b', 'blackjack', 8)),
    'footprint': dict.fromkeys(FOOTPRINT, 0),
}


def same_shape(actual, reference):
    if type(actual) is not type(reference):
        return False
    if isinstance(reference, dict):
        return actual.keys() == reference.keys() and all(same_shape(actual[k], reference[k]) for k in reference)
    if isinstance(reference, tuple):
        return len(actual) == len(reference) and all(same_shape(a, b) for a, b in zip(actual, reference))
    return True


def parity(off, on):
    # Fixed fixture shape prevents two incomplete captures from falsely comparing equal.
    if not (same_shape(off, CONTROL) and same_shape(on, CONTROL)):
        return {'shape'}
    differences = {key for key in CONTROL.keys() - {'footprint'} if off[key] != on[key]}
    differences.update('footprint.' + key for key in FOOTPRINT if off['footprint'][key] or on['footprint'][key])
    return differences


def verify_parity():
    off, on = deepcopy(CONTROL), deepcopy(CONTROL)
    equal(parity(off, on), set(), 'equal, zero-footprint control')
    for key, changed in (
        ('effects', rows(E1, MAIN, (*SIDE[:-1], -499), RETURN)),
        ('effects', tuple(reversed(CONTROL['effects']))),
        ('terminals', ((E1, 'r1', 1500, 1499, 0),)),
        ('terminals', ((E2, 'r1', 1500, 1500, 0),)),
        ('transitions', ((1, 'stage', 'r1'), CONTROL['transitions'][1])),
        ('draws', tuple(reversed(CONTROL['draws']))),
        ('draws', (CONTROL['draws'][0], (*CONTROL['draws'][1][:-1], 9))),
        ('closing', 10001),
    ):
        equal(parity(off, {**on, key: changed}), {key}, 'parity mutation: ' + key)
    for key in FOOTPRINT:
        for side in (0, 1):
            pair = [deepcopy(off), deepcopy(on)]
            pair[side]['footprint'][key] = 1
            equal(parity(*pair), {'footprint.' + key}, f'nonzero footprint {key}, side {side}')
        nonzero_both = deepcopy(off)
        nonzero_both['footprint'][key] = 1
        equal(parity(nonzero_both, nonzero_both), {'footprint.' + key}, f'matching nonzero footprint {key}')
    incomplete = {**off, 'draws': ()}
    equal(parity(incomplete, incomplete), {'shape'}, 'matching incomplete capture')
    extra = {**off, 'unexpectedField': 'fixture-only'}
    equal(parity(extra, extra), {'shape'}, 'matching disallowed field')
    nested_extra = {**off, 'footprint': {**off['footprint'], 'unexpectedField': 'fixture-only'}}
    equal(parity(nested_extra, nested_extra), {'shape'}, 'matching disallowed nested field')
    missing_count = {**on, 'footprint': {k: 0 for k in FOOTPRINT if k != 'rngCalls'}}
    equal(parity(off, missing_count), {'shape'}, 'missing footprint count')


def bind_witness(path, doc):
    # Bind already-sanitized observations only. This never opens a browser or a store.
    data = path.read_bytes()
    equal(sha256(data).hexdigest(), WITNESS_DIGEST, '#51 sanitized packet SHA-256')
    require(WITNESS_DIGEST in doc and BUILD in doc, 'documented #51 pins')
    receipt = json.loads(data)
    equal((receipt['schema'], receipt['source'], receipt['tree'], receipt['distManifestSha256'],
           receipt['distFilesVerifiedBeforeAndAfter']),
          ('blackjack-observatory-mounted-evidence/v1', PIN, TREE, BUILD, 903), '#51 source/build binding')
    equal((receipt['acceptedDealsObserved'], receipt['naturalsObserved'], receipt['receiptConsistencyChecks']),
          (10, 0, 197), '#51 bounded sample counts')
    windows = receipt['windows']
    equal((len(windows), sum(len(window['newGameRows']) for window in windows),
           sum(bool(window['newGameRows']) for window in windows)), (10, 10, 9), '#51 summary grains')
    require(all(window['crossStreamIdentity'] == 'UNKNOWN' for window in windows), '#51 identity stays unknown')
    interrupted = windows[-1]
    equal((interrupted['window'], interrupted['before']['persistedGC'], interrupted['after']['persistedGC'],
           interrupted['walletDeltaGC'], [row['type'] for row in interrupted['newWalletRows']], interrupted['newGameRows']),
          ('interruption', '972.45', '967.44', '-5.01', ['bet'], []), '#51 accepted debit without summary')
    opening = receipt['opening']
    equal((opening['headerGC'], opening['persistedGC'], opening['walletState'], opening['gameState']),
          ('1000', None, 'absent', 'absent'), '#51 display is not a persisted opening')
    peer = receipt['passiveTabAfterFourDeals']
    equal((peer['persistedGC'], peer['walletRows'], peer['gameRows'], peer['headerGC'], peer['visibleActivityRows']),
          ('982.47', 9, 5, '1000', 0), '#51 passive peer at sampled cut')
    for name in ('activityAfterReload', 'passiveTabAfterReload'):
        cut = receipt[name]
        equal((cut['persistedGC'], cut['walletRows'], cut['gameRows'], cut['headerGC'],
               cut['visibleActivityRows'], cut['recentBlackjackNonce']),
              ('967.44', 17, 10, '967.44', 17, 207), '#51 ' + name)
    remount = receipt['blackjackRemount']
    require(receipt['reloadOwnStreamIdsAndAllowlistedFieldsStable'] is True
            and remount['sameWalletAndGameRowsByID'] is True
            and remount['displayIdleWithNoRecoveredHand'] is True, '#51 bounded readback/remount')
    equal(remount['cut']['recentBlackjackNonce'], 414, '#51 remount sampled nonce')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, default=Path.cwd(), help='candidate Git checkout (default: cwd)')
    parser.add_argument('--witness', type=Path, help='final sanitized #51 receipt (default: sibling if present)')
    args = parser.parse_args()
    try:
        source_scope(args.repo)
        directory = Path(__file__).resolve().parent
        doc = (directory / 'obs-01-inventory.md').read_text(encoding='utf-8')
        verify_inventory(args.repo, doc)
        verify_accounting()
        verify_identity_and_faults()
        verify_parity()
        witness = args.witness or directory / 'obs51-evidence.json'
        bound_witness = args.witness is not None or witness.exists()
        if bound_witness:
            bind_witness(witness, doc)
    except (ValueError, OSError, subprocess.CalledProcessError, KeyError) as error:
        print(f'OBS-01 FAIL: {error}', file=sys.stderr)
        return 1
    print('OBS-01 PASS (offline only): 57 fixed/browse + 1 parameter; 91 leaves; 67 slot mode cells; '
          '60 Cases × 4 quantities; detached accounting/transition/identity/fault/parity controls.')
    if bound_witness:
        print('OBS-51 receipt binding PASS: pinned sanitized file and bounded readbacks (no runtime test).')
    else:
        print('OBS-51 receipt binding NOT RUN: no sibling or --witness provided.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
