export function Loading({ label }: { label: string }) {
  return (
    <p className="loading" role="status">
      <span className="loading-ball" aria-hidden="true" />
      {label}…
    </p>
  );
}
