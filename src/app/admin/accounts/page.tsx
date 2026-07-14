import type { Metadata } from "next";

import { PlatformAccountList } from "@/components/admin/platform-account-list";

export const metadata: Metadata = { title: "平台账号" };

export default function AdminAccountsPage() { return <PlatformAccountList />; }
