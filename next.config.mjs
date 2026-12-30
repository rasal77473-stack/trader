/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['pg'],
  typescript: {
    ignoreBuildErrors: true,
  },
};

export default nextConfig;
