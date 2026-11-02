import Link from "next/link";

export default function NotFound() {
  return (
    <div className="stage">
      <div className="device">
        <main className="screen">
          <p className="kicker">AthleteVision</p>
          <h1>This page is not in the app.</h1>
          <div className="actions" style={{ marginTop: 28 }}>
            <Link className="btn btn-primary btn-block" href="/">
              Back to the start
            </Link>
          </div>
        </main>
      </div>
    </div>
  );
}
