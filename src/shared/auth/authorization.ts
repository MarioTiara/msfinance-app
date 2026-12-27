import { ForbiddenError } from "@/shared/domain/errors";
import type { MenuKey, TenantContext } from "./tenant-context";

/**
 * Ensures the authenticated user is the Household OWNER.
 */
export function requireOwner(ctx: TenantContext): void {
  if (ctx.role !== "OWNER") {
    throw new ForbiddenError(
      "Only the household owner can perform this action",
      "OWNER_REQUIRED",
    );
  }
}

/**
 * Ensures the authenticated user has access to the requested menu/module.
 * Household OWNER always has access to all menus.
 */
export function requireMenuAccess(ctx: TenantContext, menu: MenuKey): void {
  if (ctx.role === "OWNER") {
    return;
  }

  if (!ctx.allowedMenus.includes(menu)) {
    throw new ForbiddenError(
      `Access to menu "${menu}" is not permitted`,
      "MENU_ACCESS_DENIED",
    );
  }
}

/**
 * Returns the deduplicated list of member IDs whose data this user may view
 * within their household. Always includes the user's own memberId.
 */
export function getVisibleMemberIds(ctx: TenantContext): string[] {
  const uniqueIds = new Set<string>([ctx.memberId]);
  for (const id of ctx.visibleMemberIds) {
    if (id.trim().length > 0) {
      uniqueIds.add(id);
    }
  }
  return Array.from(uniqueIds);
}

/**
 * Checks whether the authenticated user is allowed to view a specific member's
 * data within their household.
 */
export function canViewMember(
  ctx: TenantContext,
  targetMemberId: string,
): boolean {
  if (ctx.role === "OWNER") {
    return true;
  }
  return getVisibleMemberIds(ctx).includes(targetMemberId);
}
