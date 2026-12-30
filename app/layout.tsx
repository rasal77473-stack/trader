import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {title:"CCX — Caliph Campus Exchange",description:"Caliph Life School Commerce Department · Campus exchange",icons:{icon:"/favicon.svg"},robots:{index:false,follow:false}};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="en"><head><link rel="preload" as="image" href="/market-walk/garden-path.webp"/><link rel="preload" as="image" href="/market-walk/garden-walkers.webp"/></head><body>{children}</body></html>}
