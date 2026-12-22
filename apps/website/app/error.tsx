'use client'
export default function ErrorPage({ reset }: { reset: () => void }) { return <div className="wrap section"><h1>This page could not be loaded</h1><p className="lead">Our server did not answer. Please try again.</p><button className="btn" onClick={reset}>Try again</button></div> }
