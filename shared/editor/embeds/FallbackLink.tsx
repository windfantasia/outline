type Props = {
  /** The address of the embed. */
  href: string;
};

/**
 * A plain link for the address of an embed that cannot be shown.
 */
function FallbackLink({ href }: Props) {
  let safe = false;
  try {
    const { protocol } = new URL(href);
    safe = protocol === "http:" || protocol === "https:";
  } catch {
    safe = false;
  }

  // The wrapper of an embed has no line height, as it is made for frames.
  return (
    <div style={{ lineHeight: 1.6, whiteSpace: "normal" }}>
      {safe ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {href}
        </a>
      ) : (
        <span>{href}</span>
      )}
    </div>
  );
}

export default FallbackLink;
