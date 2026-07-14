import { checkinHandlers } from "@/lib/checkin-handlers";

export const runtime = "nodejs";
export const maxDuration = 120;

export const POST = checkinHandlers.singlePOST;
