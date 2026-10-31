import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { NextResponse } from 'next/server';
import { defineRoute } from '@/lib/http/route';
import { brandSchema } from '@/lib/schemas/brand';
import { validateBrand } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user }) => ({ brands: store().brands(user.id) }),
});
export const POST = defineRoute({
  auth: 'required',
  input: brandSchema,
  mapError: legacyErrors(),
  handler: async ({ input, user }) =>
    NextResponse.json({ brand: store().saveBrand(user.id, validateBrand(input)) }, { status: 201 }),
});
