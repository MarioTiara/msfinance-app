import type { PhysicalAssetRepository } from "@/modules/wealth/domain/physical-asset.repository";
import { computeNetWorthSummary } from "@/modules/wealth/domain/physical-asset.rules";
import {
  toNetWorthSummaryDto,
  type NetWorthSummaryDto,
} from "@/modules/wealth/interface/physical-asset.dto";
import {
  getVisibleMemberIds,
  requireMenuAccess,
} from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";

export class GetNetWorthSummaryUseCase {
  constructor(private readonly repository: PhysicalAssetRepository) {}

  public async execute(ctx: TenantContext): Promise<NetWorthSummaryDto> {
    requireMenuAccess(ctx, "wealth");

    const visibleMemberIds =
      ctx.role === "OWNER" ? undefined : getVisibleMemberIds(ctx);

    const dataset = await this.repository.loadNetWorthDataset(ctx.householdId, {
      visibleMemberIds,
    });

    const summary = computeNetWorthSummary(dataset);
    return toNetWorthSummaryDto(summary);
  }
}
