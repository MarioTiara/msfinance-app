import type { InvestmentRepository } from "@/modules/wealth/domain/investment.repository";
import { normalizeTickerOrName } from "@/modules/wealth/domain/investment.rules";
import {
  toAssetMarketValueDto,
  type AssetMarketValueDto,
  type ListAssetMarketValuesQueryDto,
  type UpdateAssetMarketValueDto,
  type UpsertAssetMarketValueDto,
} from "@/modules/wealth/interface/investment.dto";
import { requireMenuAccess } from "@/shared/auth/authorization";
import type { TenantContext } from "@/shared/auth/tenant-context";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@/shared/domain/errors";
import type { Money } from "@/shared/domain/money";

function assertPositivePrice(price: Money): void {
  if (!price.isPositive()) {
    throw new ValidationError(
      "currentPrice must be greater than 0",
      [{ field: "currentPrice", message: "Must be greater than 0" }],
      "INVALID_MARKET_PRICE",
    );
  }
}

export class ListAssetMarketValuesUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    query?: ListAssetMarketValuesQueryDto,
  ): Promise<AssetMarketValueDto[]> {
    requireMenuAccess(ctx, "wealth");

    const rows = await this.investmentRepository.listMarketValues(
      ctx.householdId,
      {
        instrumentType: query?.instrumentType,
        tickerOrName: query?.tickerOrName,
      },
    );

    return rows.map(toAssetMarketValueDto);
  }
}

export class GetAssetMarketValueUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    id: string,
  ): Promise<AssetMarketValueDto> {
    requireMenuAccess(ctx, "wealth");

    const row = await this.investmentRepository.findMarketValueById(
      ctx.householdId,
      id,
    );
    if (!row) {
      throw new NotFoundError(
        "Asset market value not found",
        "MARKET_VALUE_NOT_FOUND",
      );
    }

    return toAssetMarketValueDto(row);
  }
}

export class CreateAssetMarketValueUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    input: UpsertAssetMarketValueDto,
  ): Promise<AssetMarketValueDto> {
    requireMenuAccess(ctx, "wealth");
    assertPositivePrice(input.currentPrice);

    const normalizedTicker = normalizeTickerOrName(
      input.instrumentType,
      input.tickerOrName,
    );

    const existing = await this.investmentRepository.findMarketValueByInstrument(
      ctx.householdId,
      input.instrumentType,
      normalizedTicker,
    );
    if (existing) {
      throw new ConflictError(
        `Market value for ${input.instrumentType} "${normalizedTicker}" already exists`,
        "MARKET_VALUE_ALREADY_EXISTS",
      );
    }

    const created = await this.investmentRepository.createMarketValue(
      ctx.householdId,
      {
        instrumentType: input.instrumentType,
        tickerOrName: normalizedTicker,
        currentPrice: input.currentPrice,
      },
    );

    return toAssetMarketValueDto(created);
  }
}

export class UpsertAssetMarketValueUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    input: UpsertAssetMarketValueDto,
  ): Promise<AssetMarketValueDto> {
    requireMenuAccess(ctx, "wealth");
    assertPositivePrice(input.currentPrice);

    const normalizedTicker = normalizeTickerOrName(
      input.instrumentType,
      input.tickerOrName,
    );

    const upserted = await this.investmentRepository.upsertMarketValue(
      ctx.householdId,
      {
        instrumentType: input.instrumentType,
        tickerOrName: normalizedTicker,
        currentPrice: input.currentPrice,
      },
    );

    return toAssetMarketValueDto(upserted);
  }
}

export class UpdateAssetMarketValueUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    id: string,
    input: UpdateAssetMarketValueDto,
  ): Promise<AssetMarketValueDto> {
    requireMenuAccess(ctx, "wealth");
    assertPositivePrice(input.currentPrice);

    const updated = await this.investmentRepository.updateMarketValue(
      ctx.householdId,
      id,
      { currentPrice: input.currentPrice },
    );
    if (!updated) {
      throw new NotFoundError(
        "Asset market value not found",
        "MARKET_VALUE_NOT_FOUND",
      );
    }

    return toAssetMarketValueDto(updated);
  }
}

export class DeleteAssetMarketValueUseCase {
  constructor(private readonly investmentRepository: InvestmentRepository) {}

  public async execute(
    ctx: TenantContext,
    id: string,
  ): Promise<{ deleted: true; id: string }> {
    requireMenuAccess(ctx, "wealth");

    const deleted = await this.investmentRepository.deleteMarketValue(
      ctx.householdId,
      id,
    );
    if (!deleted) {
      throw new NotFoundError(
        "Asset market value not found",
        "MARKET_VALUE_NOT_FOUND",
      );
    }

    return { deleted: true, id };
  }
}
