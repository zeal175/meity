"use client";

/** A labelled field with a * when it is required and its problem under it. */
export function TextField({
  label,
  required = false,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={error ? "field has-error" : "field"}>
      <span className="field-label">
        {label}
        {required ? <Req /> : null}
      </span>
      {children}
      {error ? <span className="field-error">{error}</span> : null}
    </label>
  );
}

/** The mandatory-field mark. */
export function Req() {
  return (
    <>
      {" "}
      <b className="req" aria-hidden="true">
        *
      </b>
    </>
  );
}
