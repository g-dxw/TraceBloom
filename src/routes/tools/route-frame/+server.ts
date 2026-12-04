import { redirect } from '@sveltejs/kit';
import { base } from '$app/paths';

export function GET() {
    redirect(308, `${base}/`);
}

export const HEAD = GET;
