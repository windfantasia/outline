type Props = {
  /** The size of the icon, 24px is default to match standard icons */
  size?: number;
  /** The color of the icon, defaults to the current text color */
  fill?: string;
};

export default function Icon({ size = 24, fill = "currentColor" }: Props) {
  return (
    <svg
      fill={fill}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      version="1.1"
    >
      <path d="M11.3 4.03A8 8 0 1 0 17.66 6.34L15.93 7.57A5.7 5.7 0 1 1 11.4 5.92Z" />
      <path d="M14.9 4.3L14.8 11.9A2.8 2.8 0 1 1 9.75 10.35Z" />
    </svg>
  );
}
