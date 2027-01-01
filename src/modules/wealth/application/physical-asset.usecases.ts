import type { PhysicalAssetRepository } from "@/modules/wealth/domain/physical-asset.repository";
import { validatePhysicalAssetRules } from "@/modules/wealth/domain/physical-asset.rules";
import {
  toPhysicalAssetDto,
  type CreatePhysicalAssetDto,
  type ListPhysicalAssetsQueryDto,
  type PhysicalAssetDto,
  type UpdatePhysicalAssetDto,
} from "@/modules/wealth/interface/physical-asset.dto";
import { requireMenuAccess } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import { NotFoundError, ValidationError } from "@/shared/domain/errors";
import { Money } from "@/shared/domain/money";

export interface ListPhysicalAssetsResult {
  items: PhysicalAssetDto[];
  meta: {
    total: number;
    totalAcquisitionValue: string;
    totalCurrentValue: string;
    totalUnrealizedGainLoss: string;
    totalAnnualTaxAmount: string;
  };
}

export class ListPhysicalAssetsUseCase {
  constructor(private readonly repository: PhysicalAssetRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListPhysicalAssetsQueryDto,
  ): Promise<ListPhysicalAssetsResult> {
    requireMenuAccess(ctx, "wealth");

    const rows = await this.repository.list(ctx.householdId, {
      assetType: query?.assetType,
      financialTargetId: query?.financialTargetId,
    });

    let totalAcquisition = Money.zero();
    let totalCurrent = Money.zero();
    let totalAnnualTax = Money.zero();

    for (const row of rows) {
      totalAcquisition = totalAcquisition.add(row.acquisitionValue);
      totalCurrent = totalCurrent.add(row.currentValue);
      if (row.annualTaxAmount !== null) {
        totalAnnualTax = totalAnnualTax.add(row.annualTaxAmount);
      }
    }

    return {
      items: rows.map(toPhysicalAssetDto),
      meta: {
        total: rows.length,
        totalAcquisitionValue: totalAcquisition.toDecimalString(),
        totalCurrentValue: totalCurrent.toDecimalString(),
        totalUnrealizedGainLoss: totalCurrent
          .subtract(totalAcquisition)
          .toDecimalString(),
        totalAnnualTaxAmount: totalAnnualTax.toDecimalString(),
      },
    };
  }
}

export class GetPhysicalAssetUseCase {
  constructor(private readonly repository: PhysicalAssetRepository) {}

  public async execute(
    ctx: TenantContext,
    assetId: string,
  ): Promise<PhysicalAssetDto> {
    requireMenuAccess(ctx, "wealth");

    const asset = await this.repository.findById(ctx.householdId, assetId);
    if (!asset) {
      throw new NotFoundError(
        "Physical asset not found",
        "PHYSICAL_ASSET_NOT_FOUND",
      );
    }

    return toPhysicalAssetDto(asset);
  }
}

export class CreatePhysicalAssetUseCase {
  constructor(private readonly repository: PhysicalAssetRepository) {}

  public async execute(
    ctx: TenantContext,
    input: CreatePhysicalAssetDto,
  ): Promise<PhysicalAssetDto> {
    requireMenuAccess(ctx, "wealth");

    const resolvedCurrentValue = input.currentValue ?? input.acquisitionValue;
    const validatedRates = validatePhysicalAssetRules({
      acquisitionValue: input.acquisitionValue,
      currentValue: resolvedCurrentValue,
      annualDepreciationRate: input.annualDepreciationRate,
      annualAppreciationRate: input.annualAppreciationRate,
      annualTaxAmount: input.annualTaxAmount,
    });

    if (input.financialTargetId !== null) {
      const targetExists =
        await this.repository.financialTargetExistsInHousehold(
          ctx.householdId,
          input.financialTargetId,
        );
      if (!targetExists) {
        throw new ValidationError(
          "financialTargetId does not exist in your household",
          [
            {
              field: "financialTargetId",
              message: "Financial target not found in your household",
            },
          ],
          "FINANCIAL_TARGET_NOT_FOUND",
        );
      }
    }

    const created = await this.repository.create(ctx.householdId, {
      assetType: input.assetType,
      name: input.name.trim(),
      detail: input.detail,
      acquisitionValue: input.acquisitionValue,
      currentValue: resolvedCurrentValue,
      annualDepreciationRate: validatedRates.annualDepreciationRate,
      annualAppreciationRate: validatedRates.annualAppreciationRate,
      annualTaxAmount: input.annualTaxAmount,
      financialTargetId: input.financialTargetId,
      acquiredAt: input.acquiredAt,
    });

    return toPhysicalAssetDto(created);
  }
}

export class UpdatePhysicalAssetUseCase {
  constructor(private readonly repository: PhysicalAssetRepository) {}

  public async execute(
    ctx: TenantContext,
    assetId: string,
    input: UpdatePhysicalAssetDto,
  ): Promise<PhysicalAssetDto> {
    requireMenuAccess(ctx, "wealth");

    const existing = await this.repository.findById(ctx.householdId, assetId);
    if (!existing) {
      throw new NotFoundError(
        "Physical asset not found",
        "PHYSICAL_ASSET_NOT_FOUND",
      );
    }

    const nextAcquisition = input.acquisitionValue ?? existing.acquisitionValue;
    const nextCurrent = input.currentValue ?? existing.currentValue;
    const nextDepInput =
      input.annualDepreciationRate !== undefined
        ? input.annualDepreciationRate
        : existing.annualDepreciationRate;
    const nextAppInput =
      input.annualAppreciationRate !== undefined
        ? input.annualAppreciationRate
        : existing.annualAppreciationRate;
    const nextTax =
      input.annualTaxAmount !== undefined
        ? input.annualTaxAmount
        : existing.annualTaxAmount;

    const validatedRates = validatePhysicalAssetRules({
      acquisitionValue: nextAcquisition,
      currentValue: nextCurrent,
      annualDepreciationRate: nextDepInput,
      annualAppreciationRate: nextAppInput,
      annualTaxAmount: nextTax,
    });

    if (
      input.financialTargetId !== undefined &&
      input.financialTargetId !== null
    ) {
      const targetExists =
        await this.repository.financialTargetExistsInHousehold(
          ctx.householdId,
          input.financialTargetId,
        );
      if (!targetExists) {
        throw new ValidationError(
          "financialTargetId does not exist in your household",
          [
            {
              field: "financialTargetId",
              message: "Financial target not found in your household",
            },
          ],
          "FINANCIAL_TARGET_NOT_FOUND",
        );
      }
    }

    const updated = await this.repository.update(ctx.householdId, assetId, {
      assetType: input.assetType,
      name: input.name?.trim(),
      detail: input.detail,
      acquisitionValue: input.acquisitionValue,
      currentValue: input.currentValue,
      annualDepreciationRate:
        input.annualDepreciationRate !== undefined
          ? validatedRates.annualDepreciationRate
          : undefined,
      annualAppreciationRate:
        input.annualAppreciationRate !== undefined
          ? validatedRates.annualAppreciationRate
          : undefined,
      annualTaxAmount: input.annualTaxAmount,
      financialTargetId: input.financialTargetId,
      acquiredAt: input.acquiredAt,
    });

    if (!updated) {
      throw new NotFoundError(
        "Physical asset not found",
        "PHYSICAL_ASSET_NOT_FOUND",
      );
    }

    return toPhysicalAssetDto(updated);
  }
}

export class DeletePhysicalAssetUseCase {
  constructor(private readonly repository: PhysicalAssetRepository) {}

  public async execute(
    ctx: TenantContext,
    assetId: string,
  ): Promise<{ deleted: true; id: string }> {
    requireMenuAccess(ctx, "wealth");

    const deleted = await this.repository.delete(ctx.householdId, assetId);
    if (!deleted) {
      throw new NotFoundError(
        "Physical asset not found",
        "PHYSICAL_ASSET_NOT_FOUND",
      );
    }

    return { deleted: true, id: assetId };
  }
}
