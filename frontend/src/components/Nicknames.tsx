/** “King James”, “The King”. A server from before step 5.3 sends none. */
export function Nicknames({ names = [] }: { names?: string[] }) {
  if (names.length === 0) return null;
  return (
    <p className="nicknames">
      <span className="visually-hidden">Known as </span>
      {names.map((name, index) => (
        <span key={name}>
          “{name}”{index < names.length - 1 && ', '}
        </span>
      ))}
    </p>
  );
}
