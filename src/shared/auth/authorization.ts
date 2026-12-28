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

/**
 * Returns true only when the authenticated member is subject to category-level
 * access restrictions. Household OWNER or unrestricted members always return false.
 */
export function isCategoryRestrictedMember(ctx: TenantContext): boolean {
  return ctx.role !== "OWNER" && ctx.isCategoryRestricted;
}

/**
 * Returns the deduplicated list of allowed category IDs when the member is
 * category-restricted, or `null` when unrestricted (OWNER or isCategoryRestricted=false).
 */
export function getAllowedCategoryIds(ctx: TenantContext): string[] | null {
  if (!isCategoryRestrictedMember(ctx)) {
    return null;
  }

  const uniqueIds = new Set<string>();
  for (const id of ctx.allowedCategoryIds) {
    if (id.trim().length > 0) {
      uniqueIds.add(id);
    }
  }
  return Array.from(uniqueIds);
}

/**
 * Enforces category-level access control for restricted members.
 * No-op for OWNER or unrestricted members.
 */
export function assertCategoryAccess(
  ctx: TenantContext,
  categoryId: string | null,
): void {
  const allowedIds = getAllowedCategoryIds(ctx);
  if (allowedIds === null) {
    return;
  }

  if (categoryId === null || !allowedIds.includes(categoryId)) {
    throw new ForbiddenError(
      "You do not have permission to access this category",
      "CATEGORY_ACCESS_DENIED",
    );
  }
}

/**
 * Restricted members have read-only access to their assigned monthly budget items.
 */
export function requireUnrestrictedBudgetWrite(ctx: TenantContext): void {
  if (isCategoryRestrictedMember(ctx)) {
    throw new ForbiddenError(
      "Category-restricted members have read-only access to monthly budgets",
      "BUDGET_READ_ONLY",
    );
  }
}
