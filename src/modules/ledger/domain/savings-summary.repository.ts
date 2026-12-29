import type {
  PocketRawTransaction,
  SavingsPocketAccount,
  SinkingFundRawData,
} from "./savings-summary.entity";

export interface SavingsSummaryQueryFilter {
  accountId?: string;
  includeArchived?: boolean;
  visibleMemberIds?: readonly string[];
  allowedCategoryIds?: readonly string[];
}

export interface SavingsSummaryRepository {
  listSavingsPockets(
    householdId: string,
    filter?: SavingsSummaryQueryFilter,
  ): Promise<SavingsPocketAccount[]>;
  listPocketTransactions(
    householdId: string,
    pocketIds: readonly string[],
    visibleMemberIds?: readonly string[],
  ): Promise<PocketRawTransaction[]>;
  listSinkingFundsData(
    householdId: string,
    filter?: {
      includeArchived?: boolean;
      visibleMemberIds?: readonly string[];
      allowedCategoryIds?: readonly string[];
    },
  ): Promise<SinkingFundRawData[]>;
}
