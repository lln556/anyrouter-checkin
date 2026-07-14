import { checkinHandlers } from "@/lib/checkin-handlers";

export const runtime = "nodejs";
export const maxDuration = 300;

export const POST = checkinHandlers.batchPOST;
