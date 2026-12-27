import "./style.css";
import "@fontsource-variable/inter";
export const metadata = {
  title: "Relay / Agent evaluations",
  description: "Explore Protein Pantry evaluation traces",
  robots: { index: false, follow: false },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
