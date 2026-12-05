import QRCode from "qrcode";
import { useEffect, useState } from "react";

interface QrCodeSvgProps {
  value: string;
  size?: number;
  className?: string;
}

export function QrCodeSvg({ value, size = 140, className = "" }: QrCodeSvgProps) {
  const [svgMarkup, setSvgMarkup] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    QRCode.toString(value, {
      type: "svg",
      margin: 1,
      width: size,
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((svg) => {
        if (!cancelled) setSvgMarkup(svg);
      })
      .catch(() => {
        if (!cancelled) setSvgMarkup("");
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (!svgMarkup) {
    return (
      <div
        className={`flex items-center justify-center rounded bg-white text-[10px] text-black ${className}`}
        style={{ width: size, height: size }}
      >
        QR
      </div>
    );
  }

  return (
    <div
      className={`inline-block overflow-hidden rounded bg-white p-1.5 ${className}`}
      style={{ width: size + 12, height: size + 12 }}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
}
