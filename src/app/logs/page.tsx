import type { Metadata } from "next";

import { LogTable } from "@/components/logs/log-table";

export const metadata: Metadata = { title: "签到记录" };

export default function LogsPage() { return <LogTable />; }
