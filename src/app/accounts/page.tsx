import type { Metadata } from "next";

import { AccountList } from "@/components/accounts/account-list";

export const metadata: Metadata = { title: "账号管理" };

export default function AccountsPage() { return <AccountList />; }
