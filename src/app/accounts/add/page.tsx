import type { Metadata } from "next";

import { AddAccountForm } from "@/components/accounts/add-account-form";

export const metadata: Metadata = { title: "添加账号" };

export default function AddAccountPage() { return <AddAccountForm />; }
