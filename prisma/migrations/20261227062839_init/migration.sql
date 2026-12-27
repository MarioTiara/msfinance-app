-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('OWNER', 'MEMBER');

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('BANK', 'EWALLET', 'CASH', 'POCKET', 'CREDIT_CARD');

-- CreateEnum
CREATE TYPE "CategoryType" AS ENUM ('INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "IncomeClass" AS ENUM ('ACTIVE', 'PASSIVE');

-- CreateEnum
CREATE TYPE "TransactionType" AS ENUM ('INCOME', 'EXPENSE', 'SAVING', 'TRANSFER', 'ADJUSTMENT', 'INVEST', 'DEBT_PAYMENT');

-- CreateEnum
CREATE TYPE "LoanType" AS ENUM ('BANK_LOAN', 'CREDIT_CARD', 'OTHER');

-- CreateEnum
CREATE TYPE "LoanPaymentScheme" AS ENUM ('FIXED', 'CC_FULL', 'CC_INSTALLMENT');

-- CreateEnum
CREATE TYPE "LoanStatus" AS ENUM ('ACTIVE', 'PAID_OFF');

-- CreateEnum
CREATE TYPE "InstallmentStatus" AS ENUM ('UNPAID', 'PAID');

-- CreateEnum
CREATE TYPE "InvestmentInstrumentType" AS ENUM ('STOCK', 'REKSADANA', 'GOLD_DIGITAL', 'DEPOSITO', 'BOND', 'OTHER');

-- CreateEnum
CREATE TYPE "InvestmentAction" AS ENUM ('BUY', 'SELL');

-- CreateEnum
CREATE TYPE "PhysicalAssetType" AS ENUM ('VEHICLE', 'PROPERTY', 'LAND', 'ELECTRONICS', 'PHYSICAL_GOLD', 'OTHER');

-- CreateEnum
CREATE TYPE "FundingType" AS ENUM ('CASH', 'REKSADANA', 'GOLD', 'STOCK', 'MIXED');

-- CreateEnum
CREATE TYPE "TargetStatus" AS ENUM ('IN_PROGRESS', 'ACHIEVED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "EventBudgetStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "RecurringFrequency" AS ENUM ('WEEKLY', 'MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('OVER_BUDGET', 'BUDGET_WARNING', 'BILL_DUE', 'WEEKLY_DIGEST', 'RECURRING_REMINDER');

-- CreateTable
CREATE TABLE "households" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "base_currency" TEXT NOT NULL DEFAULT 'IDR',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "households_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "household_members" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "auth_user_id" TEXT,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT,
    "role" "MemberRole" NOT NULL DEFAULT 'MEMBER',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "household_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_permissions" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "member_id" TEXT NOT NULL,
    "allowed_menus" JSONB NOT NULL DEFAULT '[]',
    "visible_member_ids" JSONB NOT NULL DEFAULT '[]',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "owner_member_id" TEXT,
    "name" TEXT NOT NULL,
    "type" "AccountType" NOT NULL,
    "is_shared" BOOLEAN NOT NULL DEFAULT true,
    "is_emergency_fund" BOOLEAN NOT NULL DEFAULT false,
    "balance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "credit_limit" DECIMAL(18,2),
    "available_limit" DECIMAL(18,2),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "type" "CategoryType" NOT NULL,
    "income_class" "IncomeClass",
    "parent_id" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_sinking_fund" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_budgets" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "period_ym" TEXT NOT NULL,
    "source_period_ym" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monthly_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_budget_items" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "budget_id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "planned_amount" DECIMAL(18,2) NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monthly_budget_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_estimators" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "item_name" TEXT NOT NULL,
    "qty" DECIMAL(10,2) NOT NULL,
    "unit" TEXT NOT NULL,
    "est_price" DECIMAL(18,2) NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budget_estimators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "member_id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "period_ym" TEXT NOT NULL,
    "type" "TransactionType" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "category_id" TEXT,
    "account_source_id" TEXT,
    "account_dest_id" TEXT,
    "financial_target_id" TEXT,
    "event_budget_id" TEXT,
    "event_budget_item_id" TEXT,
    "loan_installment_id" TEXT,
    "is_reimbursable" BOOLEAN NOT NULL DEFAULT false,
    "is_split" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "created_by" TEXT NOT NULL,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loans" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "account_id" TEXT,
    "category_id" TEXT,
    "name" TEXT NOT NULL,
    "type" "LoanType" NOT NULL,
    "payment_scheme" "LoanPaymentScheme" NOT NULL,
    "principal_amount" DECIMAL(18,2) NOT NULL,
    "total_payable" DECIMAL(18,2) NOT NULL,
    "remaining_principal" DECIMAL(18,2) NOT NULL,
    "tenor_month" INTEGER NOT NULL,
    "installment_amount" DECIMAL(18,2) NOT NULL,
    "interest_rate" DECIMAL(5,2),
    "due_day" INTEGER,
    "status" "LoanStatus" NOT NULL DEFAULT 'ACTIVE',
    "start_date" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_installments" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "loan_id" TEXT NOT NULL,
    "installment_no" INTEGER NOT NULL,
    "due_date" TIMESTAMP(3) NOT NULL,
    "principal_amount" DECIMAL(18,2) NOT NULL,
    "interest_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total_amount" DECIMAL(18,2) NOT NULL,
    "status" "InstallmentStatus" NOT NULL DEFAULT 'UNPAID',
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loan_installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "investments" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "instrument_type" "InvestmentInstrumentType" NOT NULL,
    "ticker_or_name" TEXT NOT NULL,
    "action" "InvestmentAction" NOT NULL,
    "units" DECIMAL(18,4) NOT NULL,
    "unit_price" DECIMAL(18,2) NOT NULL,
    "fee" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total_amount" DECIMAL(18,2) NOT NULL,
    "financial_target_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "investments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_market_values" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "instrument_type" "InvestmentInstrumentType" NOT NULL,
    "ticker_or_name" TEXT NOT NULL,
    "current_price" DECIMAL(18,2) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_market_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "physical_assets" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "asset_type" "PhysicalAssetType" NOT NULL,
    "name" TEXT NOT NULL,
    "detail" TEXT,
    "acquisition_value" DECIMAL(18,2) NOT NULL,
    "current_value" DECIMAL(18,2) NOT NULL,
    "annual_depreciation_rate" DECIMAL(5,2),
    "annual_appreciation_rate" DECIMAL(5,2),
    "annual_tax_amount" DECIMAL(18,2),
    "financial_target_id" TEXT,
    "acquired_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "physical_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_targets" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "target_amount" DECIMAL(18,2) NOT NULL,
    "current_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "monthly_allocation" DECIMAL(18,2),
    "funding_type" "FundingType" NOT NULL,
    "target_date" TIMESTAMP(3),
    "status" "TargetStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "financial_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_budgets" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "funding_source_note" TEXT,
    "status" "EventBudgetStatus" NOT NULL DEFAULT 'ACTIVE',
    "start_date" TIMESTAMP(3),
    "end_date" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_budget_items" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "event_budget_id" TEXT NOT NULL,
    "item_name" TEXT NOT NULL,
    "planned_amount" DECIMAL(18,2) NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_budget_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurring_rules" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "member_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "TransactionType" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "category_id" TEXT,
    "account_source_id" TEXT,
    "account_dest_id" TEXT,
    "frequency" "RecurringFrequency" NOT NULL,
    "next_run_date" TIMESTAMP(3) NOT NULL,
    "auto_post" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "household_id" TEXT NOT NULL,
    "member_id" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" JSONB,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "household_members_auth_user_id_key" ON "household_members"("auth_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "household_members_email_key" ON "household_members"("email");

-- CreateIndex
CREATE INDEX "household_members_household_id_idx" ON "household_members"("household_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_permissions_member_id_key" ON "member_permissions"("member_id");

-- CreateIndex
CREATE INDEX "member_permissions_household_id_idx" ON "member_permissions"("household_id");

-- CreateIndex
CREATE INDEX "accounts_household_id_idx" ON "accounts"("household_id");

-- CreateIndex
CREATE INDEX "accounts_household_id_is_active_idx" ON "accounts"("household_id", "is_active");

-- CreateIndex
CREATE INDEX "categories_household_id_idx" ON "categories"("household_id");

-- CreateIndex
CREATE INDEX "categories_household_id_type_is_active_idx" ON "categories"("household_id", "type", "is_active");

-- CreateIndex
CREATE INDEX "monthly_budgets_household_id_idx" ON "monthly_budgets"("household_id");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_budgets_household_id_period_ym_key" ON "monthly_budgets"("household_id", "period_ym");

-- CreateIndex
CREATE INDEX "monthly_budget_items_household_id_idx" ON "monthly_budget_items"("household_id");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_budget_items_budget_id_category_id_key" ON "monthly_budget_items"("budget_id", "category_id");

-- CreateIndex
CREATE INDEX "budget_estimators_household_id_category_id_idx" ON "budget_estimators"("household_id", "category_id");

-- CreateIndex
CREATE INDEX "transactions_household_id_period_ym_idx" ON "transactions"("household_id", "period_ym");

-- CreateIndex
CREATE INDEX "transactions_household_id_member_id_date_idx" ON "transactions"("household_id", "member_id", "date");

-- CreateIndex
CREATE INDEX "transactions_household_id_category_id_period_ym_idx" ON "transactions"("household_id", "category_id", "period_ym");

-- CreateIndex
CREATE INDEX "transactions_household_id_type_period_ym_idx" ON "transactions"("household_id", "type", "period_ym");

-- CreateIndex
CREATE INDEX "loans_household_id_status_idx" ON "loans"("household_id", "status");

-- CreateIndex
CREATE INDEX "loan_installments_household_id_status_due_date_idx" ON "loan_installments"("household_id", "status", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "loan_installments_loan_id_installment_no_key" ON "loan_installments"("loan_id", "installment_no");

-- CreateIndex
CREATE UNIQUE INDEX "investments_transaction_id_key" ON "investments"("transaction_id");

-- CreateIndex
CREATE INDEX "investments_household_id_instrument_type_idx" ON "investments"("household_id", "instrument_type");

-- CreateIndex
CREATE INDEX "asset_market_values_household_id_idx" ON "asset_market_values"("household_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_market_values_household_id_instrument_type_ticker_or__key" ON "asset_market_values"("household_id", "instrument_type", "ticker_or_name");

-- CreateIndex
CREATE INDEX "physical_assets_household_id_asset_type_idx" ON "physical_assets"("household_id", "asset_type");

-- CreateIndex
CREATE INDEX "financial_targets_household_id_status_idx" ON "financial_targets"("household_id", "status");

-- CreateIndex
CREATE INDEX "event_budgets_household_id_status_idx" ON "event_budgets"("household_id", "status");

-- CreateIndex
CREATE INDEX "event_budget_items_household_id_event_budget_id_idx" ON "event_budget_items"("household_id", "event_budget_id");

-- CreateIndex
CREATE INDEX "recurring_rules_is_active_next_run_date_idx" ON "recurring_rules"("is_active", "next_run_date");

-- CreateIndex
CREATE INDEX "recurring_rules_household_id_idx" ON "recurring_rules"("household_id");

-- CreateIndex
CREATE INDEX "notifications_household_id_member_id_is_read_idx" ON "notifications"("household_id", "member_id", "is_read");

-- AddForeignKey
ALTER TABLE "household_members" ADD CONSTRAINT "household_members_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_permissions" ADD CONSTRAINT "member_permissions_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_permissions" ADD CONSTRAINT "member_permissions_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "household_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_owner_member_id_fkey" FOREIGN KEY ("owner_member_id") REFERENCES "household_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_budgets" ADD CONSTRAINT "monthly_budgets_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_budget_items" ADD CONSTRAINT "monthly_budget_items_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_budget_items" ADD CONSTRAINT "monthly_budget_items_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "monthly_budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_budget_items" ADD CONSTRAINT "monthly_budget_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_estimators" ADD CONSTRAINT "budget_estimators_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_estimators" ADD CONSTRAINT "budget_estimators_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "household_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_source_id_fkey" FOREIGN KEY ("account_source_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_dest_id_fkey" FOREIGN KEY ("account_dest_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_financial_target_id_fkey" FOREIGN KEY ("financial_target_id") REFERENCES "financial_targets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_event_budget_id_fkey" FOREIGN KEY ("event_budget_id") REFERENCES "event_budgets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_event_budget_item_id_fkey" FOREIGN KEY ("event_budget_item_id") REFERENCES "event_budget_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_loan_installment_id_fkey" FOREIGN KEY ("loan_installment_id") REFERENCES "loan_installments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_installments" ADD CONSTRAINT "loan_installments_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_installments" ADD CONSTRAINT "loan_installments_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investments" ADD CONSTRAINT "investments_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investments" ADD CONSTRAINT "investments_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "investments" ADD CONSTRAINT "investments_financial_target_id_fkey" FOREIGN KEY ("financial_target_id") REFERENCES "financial_targets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_market_values" ADD CONSTRAINT "asset_market_values_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_assets" ADD CONSTRAINT "physical_assets_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "physical_assets" ADD CONSTRAINT "physical_assets_financial_target_id_fkey" FOREIGN KEY ("financial_target_id") REFERENCES "financial_targets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_targets" ADD CONSTRAINT "financial_targets_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_budgets" ADD CONSTRAINT "event_budgets_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_budget_items" ADD CONSTRAINT "event_budget_items_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_budget_items" ADD CONSTRAINT "event_budget_items_event_budget_id_fkey" FOREIGN KEY ("event_budget_id") REFERENCES "event_budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_rules" ADD CONSTRAINT "recurring_rules_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_rules" ADD CONSTRAINT "recurring_rules_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "household_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_rules" ADD CONSTRAINT "recurring_rules_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_rules" ADD CONSTRAINT "recurring_rules_account_source_id_fkey" FOREIGN KEY ("account_source_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_rules" ADD CONSTRAINT "recurring_rules_account_dest_id_fkey" FOREIGN KEY ("account_dest_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_household_id_fkey" FOREIGN KEY ("household_id") REFERENCES "households"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "household_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;
