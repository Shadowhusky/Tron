/** Integer coordinates keep the assistant crisp at small sizes. */
export function PixelBot() {
  return (
    <svg
      className="pixel-bot"
      viewBox="0 0 40 48"
      shapeRendering="crispEdges"
      aria-hidden
    >
      <ellipse cx="20" cy="45" rx="14" ry="1.5" fill="#2cf9b7" opacity=".14" />
      <ellipse cx="20" cy="45" rx="9" ry=".8" fill="#71ffca" opacity=".68" />
      <g className="bot-body">
        <path
          fill="#21876e"
          d="M19 4h2v6h-2zM8 14h24v16H8zM3 17h2v7H3zM35 17h2v7h-2zM13 30h14v10H13z"
        />
        <path
          fill="#57f5b4"
          d="M19 1h2v1h1v2h-1v1h-2V4h-1V2h1zM9 9h22v2h2v2h1v12h-2v2h-2v1H10v-1H8v-2H6V13h1v-2h2z"
        />
        <path fill="#0b1d23" d="M10 13h20v1h2v10h-2v2H10v-2H8V14h2z" />
        <path fill="#257c69" d="M10 12h20v1H10zM8 13h2v1H8zM30 13h2v1h-2z" />
        <path
          fill="#76ffcf"
          className="bot-eyes"
          d="M14 18h3v4h-3zM23 18h3v4h-3z"
        />
        <path
          fill="#53eaaa"
          d="M4 16h1v6H4zM35 16h1v6h-1zM14 29h12v8H14zM11 30h2v3h-1v2H9v-3h2zM27 30h2v2h2v3h-3v-2h-1zM15 39h3v2h-3zM22 39h3v2h-3z"
        />
        <path fill="#0c3935" d="M17 31h6v1h-2v4h-2v-4h-2z" />
        <path
          fill="#c6ffe3"
          d="M10 9h19v1H10zM8 11h2v1H8zM19 1h2v1h-2zM14 29h11v1H14zM7 14h1v8H7z"
        />
      </g>
    </svg>
  );
}
