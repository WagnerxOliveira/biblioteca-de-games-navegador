import {
  GET as baseGet,
  HEAD as baseHead,
  OPTIONS as baseOptions,
} from "../route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const OPTIONS = baseOptions;
export const HEAD = baseHead;
export const GET = baseGet;
