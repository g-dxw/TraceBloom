import { redirect } from '@sveltejs/kit';
import { base } from '$app/paths';

export function GET() {
    redirect(307, `${base}/`);
}

export const HEAD = GET;
