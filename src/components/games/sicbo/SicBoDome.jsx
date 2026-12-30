export default function SicBoDome({ values = [1, 2, 3], shaking = false }) {
    return (
        <div className={'sb-dome-shell ' + (shaking ? 'is-shaking' : '')} role="img" aria-label={shaking ? 'Glass dice shaker in motion' : 'Glass dice shaker'} data-values={values.slice(0, 3).join('-')}>
            <svg className="sb-dome-svg" viewBox="0 0 360 208" aria-hidden="true" focusable="false">
                <defs>
                    <radialGradient id="sbDomeGlass" cx="35%" cy="20%" r="80%">
                        <stop offset="0" stopColor="#eafff5" stopOpacity=".28" />
                        <stop offset=".44" stopColor="#86f5c2" stopOpacity=".12" />
                        <stop offset="1" stopColor="#0a3d2a" stopOpacity=".6" />
                    </radialGradient>
                    <linearGradient id="sbDomeBrass" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0" stopColor="#fff0a9" />
                        <stop offset=".24" stopColor="#d6a94c" />
                        <stop offset=".65" stopColor="#825117" />
                        <stop offset="1" stopColor="#f7d875" />
                    </linearGradient>
                    <linearGradient id="sbDomeCrimson" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" stopColor="#ff8279" />
                        <stop offset=".32" stopColor="#c32636" />
                        <stop offset="1" stopColor="#5d0715" />
                    </linearGradient>
                    <filter id="sbDomeGlow" x="-30%" y="-30%" width="160%" height="160%">
                        <feGaussianBlur stdDeviation="3" result="blur" />
                        <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                    </filter>
                    <clipPath id="sbDomeClip"><path d="M31 155C34 61 95 17 180 17s146 44 149 138H31Z" /></clipPath>
                </defs>
                <ellipse className="sb-dome-shadow" cx="180" cy="183" rx="138" ry="14" />
                <g className="sb-dome-rattle-burst" aria-hidden="true">
                    <path d="M49 101 24 86M311 101l25-15M67 58 48 36M293 58l19-22M180 34V10" />
                    <circle cx="31" cy="82" r="3" /><circle cx="329" cy="82" r="3" /><circle cx="53" cy="30" r="2" /><circle cx="307" cy="30" r="2" />
                </g>
                <path className="sb-dome-glass" d="M31 155C34 61 95 17 180 17s146 44 149 138c-45 21-229 21-298 0Z" />
                <path className="sb-dome-lens" d="M58 132C70 71 112 34 177 28c-44 22-70 56-79 104Z" />
                <path className="sb-dome-highlight" d="M76 108C88 60 118 38 157 31" />
                <ellipse className="sb-dome-rim-glow" cx="180" cy="158" rx="149" ry="24" />
                <ellipse className="sb-dome-rim" cx="180" cy="158" rx="145" ry="20" />
                <ellipse className="sb-dome-rim-inner" cx="180" cy="158" rx="131" ry="12" />
                <path className="sb-dome-base" d="M34 157c44 28 248 28 292 0l-9 25c-58 25-216 25-274 0Z" />
            </svg>
            <span className="sb-dome-label">{shaking ? 'Rattle in progress' : 'Glass shaker'}</span>
        </div>
    )
}
