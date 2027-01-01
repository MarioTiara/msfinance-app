import { requireTenantContext } from "@/modules/identity/infrastructure/auth-context";
import {
  CreateAssetMarketValueUseCase,
  ListAssetMarketValuesUseCase,
  UpsertAssetMarketValueUseCase,
} from "@/modules/wealth/application/asset-market-value.usecases";
import { investmentRepository } from "@/modules/wealth/infrastructure/prisma-investment.repository";
import {
  ListAssetMarketValuesQuerySchema,
  UpsertAssetMarketValueSchema,
} from "@/modules/wealth/interface/investment.dto";
import { created, errorResponse, ok } from "@/shared/http/response";

const listMarketValuesUseCase = new ListAssetMarketValuesUseCase(
  investmentRepository,
);
const createMarketValueUseCase = new CreateAssetMarketValueUseCase(
  investmentRepository,
);
const upsertMarketValueUseCase = new UpsertAssetMarketValueUseCase(
  investmentRepository,
);

export async function GET(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const url = new URL(request.url);
    const query = ListAssetMarketValuesQuerySchema.parse({
      instrumentType: url.searchParams.get("instrumentType") ?? undefined,
      tickerOrName: url.searchParams.get("tickerOrName") ?? undefined,
    });

    const values = await listMarketValuesUseCase.execute(ctx, query);
    return ok(values);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = UpsertAssetMarketValueSchema.parse(body);

    const value = await createMarketValueUseCase.execute(ctx, dto);
    return created(value);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireTenantContext(request);
    const body: unknown = await request.json();
    const dto = UpsertAssetMarketValueSchema.parse(body);

    const value = await upsertMarketValueUseCase.execute(ctx, dto);
    return ok(value);
  } catch (error) {
    return errorResponse(error);
  }
}
