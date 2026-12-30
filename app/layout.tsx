import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {title:"CCX — Caliph Campus Exchange",description:"Caliph Life School Commerce Department · Campus exchange",icons:{icon:"/favicon.svg"},robots:{index:false,follow:false}};
export default function RootLayout({children}:{children:React.ReactNode}) {return <html lang="en"><body>{children}</body></html>}
