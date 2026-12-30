export default function WearSpectrum({ float, wearShort = '—' }) {
    const value = Number.isFinite(Number(float)) ? Math.min(1, Math.max(0, Number(float))) : 0
    const label = Number.isFinite(Number(float)) ? `${value.toFixed(3)} ${wearShort}` : `Unknown wear ${wearShort}`
    return (
        <span className="cases-wear-spectrum" aria-label={`Wear ${label}`}>
            <span className="cases-wear-spectrum-track" aria-hidden="true">
                <i style={{ '--wear-position': `${value * 100}%` }} />
            </span>
            <b>{label}</b>
            <small>0.00 FN</small>
            <small>1.00 BS</small>
        </span>
    )
}
