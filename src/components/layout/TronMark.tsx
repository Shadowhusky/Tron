/** The husky, drawn with the same strokes as the line. The small one leaves out
 *  what would fill in below about 40px. */
export function TronMark({ detailed = false }: { detailed?: boolean }) {
  return (
    <svg
      viewBox="0 0 1024 1024"
      fill="none"
      stroke="currentColor"
      strokeWidth={detailed ? 20 : 58}
      strokeLinejoin="round"
      strokeLinecap="round"
      role="img"
      aria-label="Tron"
    >
      <path d="M293 32 228 140 182 482 113 717 405 944 468 974H557L618 944 912 717 842 482 796 140 733 32 588 254H438Z" />
      {detailed ? (
        <>
          <path d="M438 254 182 482 268 532 392 430 458 454 512 320 566 454 632 430 757 532 842 482 588 254M293 32 350 328M733 32 675 328" />
          <path d="M268 532 113 717 350 805 405 944M757 532 912 717 675 805 618 944M268 532 278 645 350 805 488 567 458 454M757 532 748 645 675 805 537 567 566 454" />
          <path d="M268 532 320 552 385 553Q410 556 424 586L445 630M320 552 345 595Q354 611 372 612H425L445 630M757 532 705 552 640 553Q615 556 601 586L580 630M705 552 680 595Q671 611 653 612H600L580 630" />
          <path d="M468 782H557L582 808 565 858 512 886 458 858 443 808ZM512 886V916L405 944M512 916 618 944" />
        </>
      ) : (
        <path d="M182 482 400 560 512 320 624 560 842 482M512 820V944" />
      )}
    </svg>
  );
}
