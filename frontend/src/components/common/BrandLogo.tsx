interface BrandLogoProps {
  className?: string;
}

export function BrandLogo({ className = 'h-9 w-9' }: BrandLogoProps) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        width="40"
        height="40"
        rx="11"
        fill="#0F192B"
        stroke="rgba(32,217,149,0.5)"
        strokeWidth="1.5"
      />
      <circle
        cx="20"
        cy="20"
        r="10.5"
        fill="rgba(32,217,149,0.12)"
        stroke="#20D995"
        strokeWidth="2"
      />
      <path
        d="M12.2 14.5C16.2 17.6 19.6 21.8 22.8 28.4"
        stroke="#20D995"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeDasharray="2.5 2.5"
      />
      <path
        d="M17.2 11.6C20.4 18.2 23.8 22.4 27.8 25.5"
        stroke="#F8FAFC"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeDasharray="2.5 2.5"
      />
      <circle cx="29.5" cy="10.5" r="3" fill="#20D995" />
    </svg>
  );
}
