export default function WearSpectrum({ float, wearShort = '—' }) {
    const value = Number.isFinite(Number(float)) ? Math.min(1, Math.max(0, Number(float))) : 0
    const hasFloat = Number.isFinite(Number(float))
    const label = hasFloat ? `${value.toFixed(3)} ${wearShort}` : `Unknown wear ${wearShort}`
    return (
        <span className="cases-wear-spectrum" aria-label={`Wear ${label}`}>
            <span className="cases-wear-spectrum-track" aria-hidden="true">
                <i style={{ '--wear-position': `${value * 100}%` }} />
            </span>
            <span className="cases-wear-spectrum-value">
                <b>{hasFloat ? value.toFixed(3) : '—'}</b>
                <strong>{wearShort}</strong>
                <span className="cases-wear-spectrum-sr">{wearShort} · {hasFloat ? value.toFixed(3) : '—'}</span>
            </span>
            <span className="cases-wear-spectrum-endpoints" aria-hidden="true">
                <small>0.00 FN</small>
                <small>1.00 BS</small>
            </span>
        </span>
    )
}
