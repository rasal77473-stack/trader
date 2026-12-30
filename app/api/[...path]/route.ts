import { handleApi } from '../../../worker/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return handleApi(request, process.env);
}

export async function POST(request: Request) {
  return handleApi(request, process.env);
}
