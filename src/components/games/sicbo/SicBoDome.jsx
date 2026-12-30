export default function SicBoDome({ values = [1, 2, 3], shaking = false }) {
    return (
        <div className={'sb-dome-shell ' + (shaking ? 'is-shaking' : '')} role="img" aria-label={shaking ? 'Glass dice shaker in motion' : 'Glass dice shaker'} data-values={values.slice(0, 3).join('-')}>
            <img className="sb-dome-image" src="/assets/games/sicbo/sicbo-dome.webp" alt="Crystal glass Sic Bo shaker dome on a brass mahogany base" draggable="false" />
            <span className="sb-dome-glass-sheen" aria-hidden="true" />
            <span className="sb-dome-rattle-burst" aria-hidden="true"><i /><i /><i /><i /><i /></span>
            <span className="sb-dome-label">{shaking ? 'Rattle in progress' : 'Glass shaker'}</span>
        </div>
    )
}
