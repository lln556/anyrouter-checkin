import { getAuthenticatedUser } from "@/lib/auth";
import {
  createUserApprovalHandlers,
  createUserApprovalRepository,
} from "@/lib/admin-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createUserApprovalHandlers({
  authenticate: (request) => getAuthenticatedUser(request as Parameters<typeof getAuthenticatedUser>[0]),
  repository: createUserApprovalRepository(),
});

export function POST(request: Request, context: { params: { id: string } }) {
  return handlers.POST(request, { userId: Number(context.params.id) });
}
