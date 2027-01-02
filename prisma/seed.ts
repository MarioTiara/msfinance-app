import {
  AccountType,
  CategoryType,
  EventBudgetStatus,
  FundingType,
  IncomeClass,
  InstallmentStatus,
  InvestmentAction,
  InvestmentInstrumentType,
  LoanPaymentScheme,
  LoanStatus,
  LoanType,
  MemberRole,
  NotificationType,
  PhysicalAssetType,
  Prisma,
  PrismaClient,
  RecurringFrequency,
  TargetStatus,
  TransactionType,
} from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const DEMO_PASSWORD = "Password123!";
const DEMO_HOUSEHOLD_EMAILS = [
  "budi@pratama.family",
  "siti@pratama.family",
  "raka@pratama.family",
  "andi@santoso.family",
];

const ALL_MENUS = [
  "dashboard",
  "transactions",
  "budgets",
  "debt",
  "wealth",
  "analytics",
  "settings",
];

function dec(amount: number | string): Prisma.Decimal {
  return new Prisma.Decimal(amount);
}

function formatPeriodYm(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function utcDate(year: number, monthIndex: number, day: number, hour = 10): Date {
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(day, 1), daysInMonth);
  return new Date(Date.UTC(year, monthIndex, clampedDay, hour, 0, 0, 0));
}

function shiftMonth(
  base: Date,
  monthOffset: number,
): { year: number; monthIndex: number; periodYm: string } {
  const totalMonths = base.getUTCFullYear() * 12 + base.getUTCMonth() + monthOffset;
  const year = Math.floor(totalMonths / 12);
  const monthIndex = ((totalMonths % 12) + 12) % 12;
  const periodYm = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  return { year, monthIndex, periodYm };
}

function addUtcDays(base: Date, days: number): Date {
  return new Date(
    Date.UTC(
      base.getUTCFullYear(),
      base.getUTCMonth(),
      base.getUTCDate() + days,
      0,
      0,
      0,
      0,
    ),
  );
}

interface SeedTxSpec {
  memberId: string;
  date: Date;
  type: TransactionType;
  amount: number;
  categoryId?: string | null;
  accountSourceId?: string | null;
  accountDestId?: string | null;
  financialTargetId?: string | null;
  eventBudgetId?: string | null;
  eventBudgetItemId?: string | null;
  loanInstallmentId?: string | null;
  isReimbursable?: boolean;
  isSplit?: boolean;
  note: string;
  createdBy: string;
}

async function seedPratamaHousehold(passwordHash: string, now: Date) {
  const m2 = shiftMonth(now, -2);
  const m1 = shiftMonth(now, -1);
  const m0 = shiftMonth(now, 0);
  const mNext = shiftMonth(now, 1);

  const currentDay = Math.min(now.getUTCDate(), 25);
  const dayInM0 = (preferredDay: number) =>
    utcDate(m0.year, m0.monthIndex, Math.min(preferredDay, Math.max(currentDay, 1)));

  // 1. Household & Members
  const household = await prisma.household.create({
    data: {
      name: "Keluarga Pratama",
      baseCurrency: "IDR",
    },
  });

  const budi = await prisma.householdMember.create({
    data: {
      householdId: household.id,
      name: "Budi Pratama",
      email: "budi@pratama.family",
      passwordHash,
      role: MemberRole.OWNER,
      isActive: true,
    },
  });

  const siti = await prisma.householdMember.create({
    data: {
      householdId: household.id,
      name: "Siti Pratama",
      email: "siti@pratama.family",
      passwordHash,
      role: MemberRole.MEMBER,
      isActive: true,
    },
  });

  const raka = await prisma.householdMember.create({
    data: {
      householdId: household.id,
      name: "Raka Pratama",
      email: "raka@pratama.family",
      passwordHash,
      role: MemberRole.MEMBER,
      isActive: true,
    },
  });

  // 2. Categories (Sandwich Generation Preset + 1 Soft-Archived Category)
  const incomeSpecs: Array<{
    key: string;
    name: string;
    incomeClass: IncomeClass;
    description: string;
  }> = [
    { key: "salary", name: "Salary", incomeClass: IncomeClass.ACTIVE, description: "Gaji bulanan tetap" },
    { key: "bonus", name: "Allowance / Bonus", incomeClass: IncomeClass.ACTIVE, description: "THR, bonus, atau tunjangan" },
    { key: "freelance", name: "Business / Freelance", incomeClass: IncomeClass.ACTIVE, description: "Proyek sampingan & usaha" },
    { key: "dividends", name: "Dividends", incomeClass: IncomeClass.PASSIVE, description: "Dividen saham & reksadana" },
    { key: "interest", name: "Interest", incomeClass: IncomeClass.PASSIVE, description: "Bunga deposito & tabungan" },
    { key: "rental", name: "Rental Income", incomeClass: IncomeClass.PASSIVE, description: "Pendapatan sewa aset" },
  ];

  const categories = new Map<string, string>();

  for (const spec of incomeSpecs) {
    const created = await prisma.category.create({
      data: {
        householdId: household.id,
        type: CategoryType.INCOME,
        incomeClass: spec.incomeClass,
        name: spec.name,
        description: spec.description,
      },
    });
    categories.set(spec.key, created.id);
  }

  const expenseGroups: Array<{
    name: string;
    description: string;
    children: Array<{
      key: string;
      name: string;
      description: string;
      isSinkingFund?: boolean;
      isArchived?: boolean;
    }>;
  }> = [
    {
      name: "Needs",
      description: "Kebutuhan pokok harian keluarga",
      children: [
        { key: "groceries", name: "Groceries", description: "Belanja bahan makanan & kebutuhan dapur" },
        { key: "household_supplies", name: "Household Supplies", description: "Sabun, kebersihan, perlengkapan rumah" },
        { key: "transportation", name: "Transportation", description: "BBM, tol, parkir, ojek online" },
        { key: "health", name: "Health & Medical", description: "Obat, klinik, vitamin keluarga" },
      ],
    },
    {
      name: "Bills / Installments",
      description: "Tagihan rutin bulanan dan cicilan",
      children: [
        { key: "utilities", name: "Electricity & Water", description: "Token PLN & tagihan PDAM" },
        { key: "internet", name: "Internet & Mobile", description: "WiFi rumah & paket data" },
        { key: "housing", name: "Housing / Rent", description: "IPL lingkungan & perawatan rumah" },
        { key: "insurance", name: "Insurance", description: "BPJS & asuransi kesehatan" },
        { key: "installments", name: "Loan & CC Installments", description: "Cicilan kendaraan & kartu kredit" },
      ],
    },
    {
      name: "Child Care & Education",
      description: "Pendidikan dan kebutuhan anak",
      children: [
        { key: "tuition", name: "School Tuition", description: "SPP bulanan & dana pendidikan", isSinkingFund: true },
        { key: "books", name: "Extracurricular & Books", description: "Les, buku, dan perlengkapan sekolah" },
      ],
    },
    {
      name: "Family Support",
      description: "Dukungan rutin untuk orang tua & keluarga besar",
      children: [
        { key: "parents_allowance", name: "Parents Allowance", description: "Kiriman bulanan orang tua" },
        { key: "parents_insurance", name: "Parents Insurance / BPJS", description: "Premi BPJS & kesehatan orang tua" },
      ],
    },
    {
      name: "Occasional Expense",
      description: "Pengeluaran periodik dan tahunan",
      children: [
        { key: "vehicle_tax", name: "Vehicle Tax", description: "Pajak STNK & servis tahunan", isSinkingFund: true },
        { key: "home_maintenance", name: "Home Maintenance", description: "Perbaikan rumah & AC", isSinkingFund: true },
        { key: "gifts", name: "Gifts & Celebrations", description: "Kado, kondangan, dan perayaan", isSinkingFund: true },
      ],
    },
    {
      name: "Wants",
      description: "Gaya hidup dan hiburan keluarga",
      children: [
        { key: "dining_out", name: "Dining Out", description: "Makan di luar, kopi, dan pesan antar" },
        { key: "entertainment", name: "Entertainment", description: "Streaming, bioskop, dan hobi" },
        { key: "shopping", name: "Shopping & Lifestyle", description: "Pakaian dan kebutuhan gaya hidup" },
        { key: "travel", name: "Travel & Vacation", description: "Liburan keluarga & staycation", isSinkingFund: true },
        {
          key: "archived_magazine",
          name: "Langganan Majalah (Archived)",
          description: "Kategori lama yang sudah diarsipkan",
          isArchived: true,
        },
      ],
    },
    {
      name: "Savings",
      description: "Alokasi tabungan dan investasi",
      children: [
        { key: "emergency_saving", name: "Emergency Fund", description: "Alokasi dana darurat" },
        { key: "investment_saving", name: "Investments", description: "Alokasi investasi rutin" },
        { key: "goal_saving", name: "Goal Savings", description: "Tabungan target jangka menengah" },
      ],
    },
  ];

  for (const group of expenseGroups) {
    const parent = await prisma.category.create({
      data: {
        householdId: household.id,
        type: CategoryType.EXPENSE,
        name: group.name,
        description: group.description,
      },
    });

    for (const child of group.children) {
      const createdChild = await prisma.category.create({
        data: {
          householdId: household.id,
          type: CategoryType.EXPENSE,
          parentId: parent.id,
          name: child.name,
          description: child.description,
          isSinkingFund: child.isSinkingFund ?? false,
          isActive: !child.isArchived,
          archivedAt: child.isArchived ? utcDate(m1.year, m1.monthIndex, 1) : null,
        },
      });
      categories.set(child.key, createdChild.id);
    }
  }

  const cat = (key: string): string => {
    const id = categories.get(key);
    if (!id) {
      throw new Error(`Missing seeded category key: ${key}`);
    }
    return id;
  };

  // 3. Member Permissions (Owner, Unrestricted Spouse, Category-Restricted Child)
  await prisma.memberPermission.createMany({
    data: [
      {
        householdId: household.id,
        memberId: budi.id,
        allowedMenus: ALL_MENUS,
        visibleMemberIds: [budi.id, siti.id, raka.id],
        isCategoryRestricted: false,
        allowedCategoryIds: [],
      },
      {
        householdId: household.id,
        memberId: siti.id,
        allowedMenus: [
          "dashboard",
          "transactions",
          "budgets",
          "debt",
          "wealth",
          "analytics",
        ],
        visibleMemberIds: [budi.id, siti.id, raka.id],
        isCategoryRestricted: false,
        allowedCategoryIds: [],
      },
      {
        householdId: household.id,
        memberId: raka.id,
        allowedMenus: ["transactions", "budgets"],
        visibleMemberIds: [raka.id],
        isCategoryRestricted: true,
        allowedCategoryIds: [
          cat("dining_out"),
          cat("entertainment"),
          cat("transportation"),
        ],
      },
    ],
  });

  // 4. Accounts / Wallets (initial opening balances before 3 months of ledger transactions)
  const openingBalances = new Map<string, number>();

  const createSeedAccount = async (input: {
    name: string;
    type: AccountType;
    ownerMemberId?: string | null;
    isShared: boolean;
    isEmergencyFund?: boolean;
    openingBalance: number;
    creditLimit?: number;
    availableLimit?: number;
    isActive?: boolean;
    archivedAt?: Date | null;
  }) => {
    const account = await prisma.account.create({
      data: {
        householdId: household.id,
        ownerMemberId: input.ownerMemberId ?? null,
        name: input.name,
        type: input.type,
        isShared: input.isShared,
        isEmergencyFund: input.isEmergencyFund ?? false,
        balance: dec(input.openingBalance),
        creditLimit: input.creditLimit !== undefined ? dec(input.creditLimit) : null,
        availableLimit:
          input.availableLimit !== undefined ? dec(input.availableLimit) : null,
        isActive: input.isActive ?? true,
        archivedAt: input.archivedAt ?? null,
      },
    });
    openingBalances.set(account.id, input.openingBalance);
    return account;
  };

  const accBca = await createSeedAccount({
    name: "BCA Utama Keluarga",
    type: AccountType.BANK,
    ownerMemberId: budi.id,
    isShared: true,
    openingBalance: 18_500_000,
  });

  const accEmergency = await createSeedAccount({
    name: "Bank Jago Dana Darurat",
    type: AccountType.POCKET,
    ownerMemberId: budi.id,
    isShared: true,
    isEmergencyFund: true,
    openingBalance: 54_000_000,
  });

  const accMandiriBudi = await createSeedAccount({
    name: "Mandiri Payroll Budi",
    type: AccountType.BANK,
    ownerMemberId: budi.id,
    isShared: false,
    openingBalance: 9_200_000,
  });

  const accGopay = await createSeedAccount({
    name: "GoPay Keluarga",
    type: AccountType.EWALLET,
    ownerMemberId: siti.id,
    isShared: true,
    openingBalance: 2_350_000,
  });

  const accCash = await createSeedAccount({
    name: "Dompet Tunai Rumah",
    type: AccountType.CASH,
    ownerMemberId: siti.id,
    isShared: true,
    openingBalance: 1_500_000,
  });

  const accSinking = await createSeedAccount({
    name: "Kantong Sinking Fund",
    type: AccountType.POCKET,
    ownerMemberId: siti.id,
    isShared: true,
    openingBalance: 12_000_000,
  });

  // CC Credit Limit = 25,000,000; active unpaid CC principals = 3,200,000 (full) + 12,500,000 (5/6 remaining) = 15,700,000
  const accCc = await createSeedAccount({
    name: "BCA Card Platinum",
    type: AccountType.CREDIT_CARD,
    ownerMemberId: budi.id,
    isShared: true,
    openingBalance: 0,
    creditLimit: 25_000_000,
    availableLimit: 9_300_000,
  });

  await createSeedAccount({
    name: "OVO Lama (Archived)",
    type: AccountType.EWALLET,
    ownerMemberId: budi.id,
    isShared: true,
    openingBalance: 0,
    isActive: false,
    archivedAt: utcDate(m1.year, m1.monthIndex, 5),
  });

  // 5. Financial Targets (Goals)
  const targetEducation = await prisma.financialTarget.create({
    data: {
      householdId: household.id,
      name: "Dana Pendidikan Raka (SMA & Kuliah)",
      targetAmount: dec(150_000_000),
      currentAmount: dec(42_500_000),
      monthlyAllocation: dec(3_000_000),
      fundingType: FundingType.MIXED,
      targetDate: utcDate(now.getUTCFullYear() + 4, 6, 1),
      status: TargetStatus.IN_PROGRESS,
    },
  });

  const targetEmergency = await prisma.financialTarget.create({
    data: {
      householdId: household.id,
      name: "Dana Darurat 6 Bulan",
      targetAmount: dec(90_000_000),
      currentAmount: dec(54_000_000),
      monthlyAllocation: dec(2_500_000),
      fundingType: FundingType.CASH,
      targetDate: utcDate(now.getUTCFullYear() + 1, 11, 31),
      status: TargetStatus.IN_PROGRESS,
    },
  });

  const targetJapan = await prisma.financialTarget.create({
    data: {
      householdId: household.id,
      name: "Liburan Keluarga Jepang",
      targetAmount: dec(45_000_000),
      currentAmount: dec(12_000_000),
      monthlyAllocation: dec(1_500_000),
      fundingType: FundingType.REKSADANA,
      targetDate: utcDate(now.getUTCFullYear() + 1, 9, 15),
      status: TargetStatus.IN_PROGRESS,
    },
  });

  await prisma.financialTarget.create({
    data: {
      householdId: household.id,
      name: "Upgrade Laptop Kerja",
      targetAmount: dec(18_000_000),
      currentAmount: dec(18_000_000),
      monthlyAllocation: dec(2_000_000),
      fundingType: FundingType.CASH,
      targetDate: utcDate(m1.year, m1.monthIndex, 28),
      status: TargetStatus.ACHIEVED,
    },
  });

  // 6. Event / Project Budgets (RAB)
  const eventLebaran = await prisma.eventBudget.create({
    data: {
      householdId: household.id,
      name: "RAB Mudik & Lebaran Keluarga",
      fundingSourceNote: "THR Budi + Kantong Sinking Fund",
      status: EventBudgetStatus.ACTIVE,
      startDate: utcDate(m1.year, m1.monthIndex, 1),
      endDate: utcDate(mNext.year, mNext.monthIndex, 20),
    },
  });

  const rabTickets = await prisma.eventBudgetItem.create({
    data: {
      householdId: household.id,
      eventBudgetId: eventLebaran.id,
      itemName: "Tiket Pesawat / Kereta PP",
      plannedAmount: dec(6_500_000),
      note: "3 penumpang dewasa/remaja",
    },
  });

  const rabThr = await prisma.eventBudgetItem.create({
    data: {
      householdId: household.id,
      eventBudgetId: eventLebaran.id,
      itemName: "Amplop THR Keluarga & Keponakan",
      plannedAmount: dec(4_000_000),
    },
  });

  const rabHampers = await prisma.eventBudgetItem.create({
    data: {
      householdId: household.id,
      eventBudgetId: eventLebaran.id,
      itemName: "Hampers & Kue Kering",
      plannedAmount: dec(2_000_000),
    },
  });

  await prisma.eventBudgetItem.create({
    data: {
      householdId: household.id,
      eventBudgetId: eventLebaran.id,
      itemName: "Baju Lebaran & Perlengkapan",
      plannedAmount: dec(2_500_000),
    },
  });

  const eventKitchen = await prisma.eventBudget.create({
    data: {
      householdId: household.id,
      name: "Renovasi Dapur Minimalis",
      fundingSourceNote: "Tabungan Mandiri",
      status: EventBudgetStatus.COMPLETED,
      startDate: utcDate(m2.year, m2.monthIndex, 1),
      endDate: utcDate(m2.year, m2.monthIndex, 28),
    },
  });

  const rabKitchenCabinet = await prisma.eventBudgetItem.create({
    data: {
      householdId: household.id,
      eventBudgetId: eventKitchen.id,
      itemName: "Kitchen Set & Kompor Tanam",
      plannedAmount: dec(8_500_000),
    },
  });

  // 7. Debt & Loans (Fixed Rate Loan, CC Full, CC Installment)
  const carLoanStart = utcDate(m2.year, m2.monthIndex, 10);
  const carLoan = await prisma.loan.create({
    data: {
      householdId: household.id,
      categoryId: cat("installments"),
      name: "Cicilan Mobil Avanza (BCA Finance)",
      type: LoanType.BANK_LOAN,
      paymentScheme: LoanPaymentScheme.FIXED,
      principalAmount: dec(96_000_000),
      totalPayable: dec(108_000_000),
      remainingPrincipal: dec(88_000_000), // 2 of 24 installments paid (4,000,000 principal each)
      tenorMonth: 24,
      installmentAmount: dec(4_500_000),
      interestRate: dec("6.25"),
      dueDay: addUtcDays(now, 3).getUTCDate(),
      status: LoanStatus.ACTIVE,
      startDate: carLoanStart,
    },
  });

  const carInstallments = [];
  for (let i = 1; i <= 24; i++) {
    let dueDate: Date;
    if (i === 1) {
      dueDate = utcDate(m2.year, m2.monthIndex, 15);
    } else if (i === 2) {
      dueDate = utcDate(m1.year, m1.monthIndex, 15);
    } else if (i === 3) {
      // D+3 from today so Bill Due Reminder cron & Upcoming Bills widget pick it up immediately!
      dueDate = addUtcDays(now, 3);
    } else {
      const shifted = shiftMonth(now, i - 3);
      dueDate = utcDate(shifted.year, shifted.monthIndex, addUtcDays(now, 3).getUTCDate());
    }

    const isPaid = i <= 2;
    const inst = await prisma.loanInstallment.create({
      data: {
        householdId: household.id,
        loanId: carLoan.id,
        installmentNo: i,
        dueDate,
        principalAmount: dec(4_000_000),
        interestAmount: dec(500_000),
        totalAmount: dec(4_500_000),
        status: isPaid ? InstallmentStatus.PAID : InstallmentStatus.UNPAID,
        paidAt: isPaid ? dueDate : null,
      },
    });
    carInstallments.push(inst);
  }

  // CC Full Payment (due D+1 from today)
  const ccFullLoan = await prisma.loan.create({
    data: {
      householdId: household.id,
      accountId: accCc.id,
      categoryId: cat("installments"),
      name: "Tagihan Kartu Kredit Bulanan",
      type: LoanType.CREDIT_CARD,
      paymentScheme: LoanPaymentScheme.CC_FULL,
      principalAmount: dec(3_200_000),
      totalPayable: dec(3_200_000),
      remainingPrincipal: dec(3_200_000),
      tenorMonth: 1,
      installmentAmount: dec(3_200_000),
      dueDay: addUtcDays(now, 1).getUTCDate(),
      status: LoanStatus.ACTIVE,
      startDate: dayInM0(1),
    },
  });

  await prisma.loanInstallment.create({
    data: {
      householdId: household.id,
      loanId: ccFullLoan.id,
      installmentNo: 1,
      dueDate: addUtcDays(now, 1),
      principalAmount: dec(3_200_000),
      interestAmount: dec(0),
      totalAmount: dec(3_200_000),
      status: InstallmentStatus.UNPAID,
    },
  });

  // CC Installment 0% (6 months, #1 paid in M-1, #2 due in 6 days)
  const ccInstLoan = await prisma.loan.create({
    data: {
      householdId: household.id,
      accountId: accCc.id,
      categoryId: cat("installments"),
      name: "Cicilan MacBook Air 0% (6 Bulan)",
      type: LoanType.CREDIT_CARD,
      paymentScheme: LoanPaymentScheme.CC_INSTALLMENT,
      principalAmount: dec(15_000_000),
      totalPayable: dec(15_000_000),
      remainingPrincipal: dec(12_500_000), // 1 of 6 paid
      tenorMonth: 6,
      installmentAmount: dec(2_500_000),
      interestRate: dec("0.00"),
      dueDay: addUtcDays(now, 6).getUTCDate(),
      status: LoanStatus.ACTIVE,
      startDate: utcDate(m1.year, m1.monthIndex, 5),
    },
  });

  const ccInstallments = [];
  for (let i = 1; i <= 6; i++) {
    let dueDate: Date;
    if (i === 1) {
      dueDate = utcDate(m1.year, m1.monthIndex, 20);
    } else if (i === 2) {
      dueDate = addUtcDays(now, 6);
    } else {
      const shifted = shiftMonth(now, i - 2);
      dueDate = utcDate(shifted.year, shifted.monthIndex, addUtcDays(now, 6).getUTCDate());
    }
    const isPaid = i === 1;
    const inst = await prisma.loanInstallment.create({
      data: {
        householdId: household.id,
        loanId: ccInstLoan.id,
        installmentNo: i,
        dueDate,
        principalAmount: dec(2_500_000),
        interestAmount: dec(0),
        totalAmount: dec(2_500_000),
        status: isPaid ? InstallmentStatus.PAID : InstallmentStatus.UNPAID,
        paidAt: isPaid ? dueDate : null,
      },
    });
    ccInstallments.push(inst);
  }

  // 8. Versioned Monthly Budgets (M-2, M-1 Auto-Carryover, M0 Auto-Carryover)
  const baseBudgetItems: Array<{ key: string; planned: number; note?: string }> = [
    { key: "groceries", planned: 4_500_000, note: "Belanja mingguan pasar & supermarket" },
    { key: "household_supplies", planned: 800_000 },
    { key: "transportation", planned: 1_800_000, note: "BBM, tol, & ojek online" },
    { key: "health", planned: 750_000 },
    { key: "utilities", planned: 1_200_000, note: "PLN & PDAM" },
    { key: "internet", planned: 550_000, note: "Biznet Home & paket data" },
    { key: "housing", planned: 600_000, note: "IPL perumahan" },
    { key: "insurance", planned: 1_250_000, note: "BPJS & asuransi" },
    { key: "installments", planned: 7_000_000, note: "Cicilan mobil & CC" },
    { key: "tuition", planned: 1_800_000, note: "SPP Raka" },
    { key: "books", planned: 500_000 },
    { key: "parents_allowance", planned: 2_500_000, note: "Kiriman rutin orang tua" },
    { key: "parents_insurance", planned: 450_000 },
    { key: "dining_out", planned: 1_500_000, note: "Makan akhir pekan & kopi" },
    { key: "entertainment", planned: 600_000, note: "Streaming & bioskop" },
    { key: "shopping", planned: 1_000_000 },
  ];

  // M-2 includes archived category to demonstrate Soft Archive historical preservation
  await prisma.monthlyBudget.create({
    data: {
      householdId: household.id,
      periodYm: m2.periodYm,
      sourcePeriodYm: null,
      items: {
        create: [
          ...baseBudgetItems.map((item) => ({
            householdId: household.id,
            categoryId: cat(item.key),
            plannedAmount: dec(item.planned),
            note: item.note ?? null,
          })),
          {
            householdId: household.id,
            categoryId: cat("archived_magazine"),
            plannedAmount: dec(150_000),
            note: "Diarsipkan bulan berikutnya",
          },
        ],
      },
    },
  });

  // M-1 auto-carried over from M-2 (excludes archived category)
  await prisma.monthlyBudget.create({
    data: {
      householdId: household.id,
      periodYm: m1.periodYm,
      sourcePeriodYm: m2.periodYm,
      items: {
        create: baseBudgetItems.map((item) => ({
          householdId: household.id,
          categoryId: cat(item.key),
          plannedAmount: dec(item.planned),
          note: item.note ?? null,
        })),
      },
    },
  });

  // M0 (current month) auto-carried over from M-1
  await prisma.monthlyBudget.create({
    data: {
      householdId: household.id,
      periodYm: m0.periodYm,
      sourcePeriodYm: m1.periodYm,
      items: {
        create: baseBudgetItems.map((item) => ({
          householdId: household.id,
          categoryId: cat(item.key),
          plannedAmount: dec(item.planned),
          note: item.note ?? null,
        })),
      },
    },
  });

  // 9. Unified Transactions across M-2, M-1, M0 (all 7 types) + synchronized account balances
  const balanceDeltas = new Map<string, number>();
  const addDelta = (accountId: string | null | undefined, delta: number) => {
    if (!accountId || delta === 0) return;
    balanceDeltas.set(accountId, (balanceDeltas.get(accountId) ?? 0) + delta);
  };

  const recordSeedTx = async (spec: SeedTxSpec) => {
    const created = await prisma.transaction.create({
      data: {
        householdId: household.id,
        memberId: spec.memberId,
        date: spec.date,
        periodYm: formatPeriodYm(spec.date),
        type: spec.type,
        amount: dec(spec.amount),
        categoryId: spec.categoryId ?? null,
        accountSourceId: spec.accountSourceId ?? null,
        accountDestId: spec.accountDestId ?? null,
        financialTargetId: spec.financialTargetId ?? null,
        eventBudgetId: spec.eventBudgetId ?? null,
        eventBudgetItemId: spec.eventBudgetItemId ?? null,
        loanInstallmentId: spec.loanInstallmentId ?? null,
        isReimbursable: spec.isReimbursable ?? false,
        isSplit: spec.isSplit ?? false,
        note: spec.note,
        createdBy: spec.createdBy,
      },
    });

    switch (spec.type) {
      case TransactionType.INCOME:
        addDelta(spec.accountDestId, spec.amount);
        break;
      case TransactionType.EXPENSE:
      case TransactionType.DEBT_PAYMENT:
        addDelta(spec.accountSourceId, -spec.amount);
        break;
      case TransactionType.SAVING:
      case TransactionType.TRANSFER:
        addDelta(spec.accountSourceId, -spec.amount);
        addDelta(spec.accountDestId, spec.amount);
        break;
      case TransactionType.ADJUSTMENT:
        addDelta(spec.accountDestId, spec.amount);
        break;
      case TransactionType.INVEST:
        if (spec.accountSourceId) addDelta(spec.accountSourceId, -spec.amount);
        if (spec.accountDestId) addDelta(spec.accountDestId, spec.amount);
        break;
    }

    return created;
  };

  const seedMonthBaseline = async (
    month: { year: number; monthIndex: number },
    opts: {
      carInstallmentId?: string;
      ccInstallmentId?: string;
      includeArchivedExpense?: boolean;
      includeKitchenRab?: boolean;
    },
  ) => {
    // Income
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 1),
      type: TransactionType.INCOME,
      amount: 22_000_000,
      categoryId: cat("salary"),
      accountDestId: accBca.id,
      note: "Gaji bulanan Budi",
      createdBy: budi.id,
    });
    await recordSeedTx({
      memberId: siti.id,
      date: utcDate(month.year, month.monthIndex, 2),
      type: TransactionType.INCOME,
      amount: 14_000_000,
      categoryId: cat("salary"),
      accountDestId: accBca.id,
      note: "Gaji bulanan Siti",
      createdBy: siti.id,
    });
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 14),
      type: TransactionType.INCOME,
      amount: 2_500_000,
      categoryId: cat("freelance"),
      accountDestId: accMandiriBudi.id,
      note: "Konsultasi proyek UI/UX",
      createdBy: budi.id,
    });
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 25),
      type: TransactionType.INCOME,
      amount: 450_000,
      categoryId: cat("interest"),
      accountDestId: accEmergency.id,
      note: "Bunga kantong dana darurat",
      createdBy: budi.id,
    });

    // Core Expenses
    await recordSeedTx({
      memberId: siti.id,
      date: utcDate(month.year, month.monthIndex, 4),
      type: TransactionType.EXPENSE,
      amount: 2_150_000,
      categoryId: cat("groceries"),
      accountSourceId: accBca.id,
      note: "Belanja bulanan supermarket",
      createdBy: siti.id,
    });
    await recordSeedTx({
      memberId: siti.id,
      date: utcDate(month.year, month.monthIndex, 18),
      type: TransactionType.EXPENSE,
      amount: 1_850_000,
      categoryId: cat("groceries"),
      accountSourceId: accGopay.id,
      note: "Belanja sayur & buah mingguan",
      createdBy: siti.id,
    });
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 6),
      type: TransactionType.EXPENSE,
      amount: 1_350_000,
      categoryId: cat("transportation"),
      accountSourceId: accBca.id,
      note: "BBM & e-toll bulanan",
      createdBy: budi.id,
    });
    await recordSeedTx({
      memberId: siti.id,
      date: utcDate(month.year, month.monthIndex, 8),
      type: TransactionType.EXPENSE,
      amount: 1_050_000,
      categoryId: cat("utilities"),
      accountSourceId: accBca.id,
      note: "Token PLN & PDAM",
      createdBy: siti.id,
    });
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 9),
      type: TransactionType.EXPENSE,
      amount: 525_000,
      categoryId: cat("internet"),
      accountSourceId: accBca.id,
      note: "Internet Biznet & pulsa",
      createdBy: budi.id,
    });
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 10),
      type: TransactionType.EXPENSE,
      amount: 1_800_000,
      categoryId: cat("tuition"),
      accountSourceId: accBca.id,
      note: "SPP bulanan Raka",
      createdBy: budi.id,
    });
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 11),
      type: TransactionType.EXPENSE,
      amount: 2_500_000,
      categoryId: cat("parents_allowance"),
      accountSourceId: accBca.id,
      note: "Kiriman bulanan orang tua",
      createdBy: budi.id,
    });
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 11),
      type: TransactionType.EXPENSE,
      amount: 450_000,
      categoryId: cat("parents_insurance"),
      accountSourceId: accBca.id,
      note: "BPJS Kesehatan orang tua",
      createdBy: budi.id,
    });
    await recordSeedTx({
      memberId: siti.id,
      date: utcDate(month.year, month.monthIndex, 12),
      type: TransactionType.EXPENSE,
      amount: 1_250_000,
      categoryId: cat("insurance"),
      accountSourceId: accBca.id,
      note: "Premi asuransi keluarga",
      createdBy: siti.id,
    });
    await recordSeedTx({
      memberId: raka.id,
      date: utcDate(month.year, month.monthIndex, 16),
      type: TransactionType.EXPENSE,
      amount: 450_000,
      categoryId: cat("dining_out"),
      accountSourceId: accGopay.id,
      note: "Jajan & makan bersama teman sekolah",
      createdBy: raka.id,
    });
    await recordSeedTx({
      memberId: siti.id,
      date: utcDate(month.year, month.monthIndex, 21),
      type: TransactionType.EXPENSE,
      amount: 850_000,
      categoryId: cat("dining_out"),
      accountSourceId: accBca.id,
      note: "Makan malam keluarga akhir pekan",
      createdBy: siti.id,
    });

    if (opts.includeArchivedExpense) {
      await recordSeedTx({
        memberId: budi.id,
        date: utcDate(month.year, month.monthIndex, 19),
        type: TransactionType.EXPENSE,
        amount: 120_000,
        categoryId: cat("archived_magazine"),
        accountSourceId: accBca.id,
        note: "Langganan majalah edisi terakhir",
        createdBy: budi.id,
      });
    }

    if (opts.includeKitchenRab) {
      await recordSeedTx({
        memberId: budi.id,
        date: utcDate(month.year, month.monthIndex, 22),
        type: TransactionType.EXPENSE,
        amount: 8_200_000,
        categoryId: cat("home_maintenance"),
        accountSourceId: accMandiriBudi.id,
        eventBudgetId: eventKitchen.id,
        eventBudgetItemId: rabKitchenCabinet.id,
        note: "Pembayaran akhir kitchen set & kompor",
        createdBy: budi.id,
      });
    }

    // Debt Payments
    if (opts.carInstallmentId) {
      await recordSeedTx({
        memberId: budi.id,
        date: utcDate(month.year, month.monthIndex, 15),
        type: TransactionType.DEBT_PAYMENT,
        amount: 4_500_000,
        categoryId: cat("installments"),
        accountSourceId: accBca.id,
        loanInstallmentId: opts.carInstallmentId,
        note: "Cicilan Mobil Avanza",
        createdBy: budi.id,
      });
    }
    if (opts.ccInstallmentId) {
      await recordSeedTx({
        memberId: budi.id,
        date: utcDate(month.year, month.monthIndex, 20),
        type: TransactionType.DEBT_PAYMENT,
        amount: 2_500_000,
        categoryId: cat("installments"),
        accountSourceId: accBca.id,
        loanInstallmentId: opts.ccInstallmentId,
        note: "Cicilan MacBook Air #1/6",
        createdBy: budi.id,
      });
    }

    // Savings & Transfers
    await recordSeedTx({
      memberId: budi.id,
      date: utcDate(month.year, month.monthIndex, 3),
      type: TransactionType.SAVING,
      amount: 2_500_000,
      categoryId: cat("emergency_saving"),
      accountSourceId: accBca.id,
      accountDestId: accEmergency.id,
      financialTargetId: targetEmergency.id,
      note: "Setoran rutin Dana Darurat",
      createdBy: budi.id,
    });
    await recordSeedTx({
      memberId: siti.id,
      date: utcDate(month.year, month.monthIndex, 5),
      type: TransactionType.SAVING,
      amount: 1_500_000,
      categoryId: cat("goal_saving"),
      accountSourceId: accBca.id,
      accountDestId: accSinking.id,
      financialTargetId: targetJapan.id,
      note: "Tabungan Liburan Jepang",
      createdBy: siti.id,
    });
    await recordSeedTx({
      memberId: siti.id,
      date: utcDate(month.year, month.monthIndex, 7),
      type: TransactionType.TRANSFER,
      amount: 2_000_000,
      accountSourceId: accBca.id,
      accountDestId: accGopay.id,
      note: "Top up GoPay Keluarga",
      createdBy: siti.id,
    });
  };

  // Seed historical months M-2 and M-1
  await seedMonthBaseline(m2, {
    carInstallmentId: carInstallments[0]?.id,
    includeArchivedExpense: true,
    includeKitchenRab: true,
  });

  await seedMonthBaseline(m1, {
    carInstallmentId: carInstallments[1]?.id,
    ccInstallmentId: ccInstallments[0]?.id,
  });

  // Seed current month (M0) with rich statuses for Dashboard, Budget, Ratios, Insights, Weekly Digest
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(1),
    type: TransactionType.INCOME,
    amount: 22_000_000,
    categoryId: cat("salary"),
    accountDestId: accBca.id,
    note: "Gaji bulanan Budi",
    createdBy: budi.id,
  });
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(2),
    type: TransactionType.INCOME,
    amount: 14_000_000,
    categoryId: cat("salary"),
    accountDestId: accBca.id,
    note: "Gaji bulanan Siti",
    createdBy: siti.id,
  });
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(3),
    type: TransactionType.INCOME,
    amount: 1_200_000,
    categoryId: cat("dividends"),
    accountDestId: accMandiriBudi.id,
    note: "Dividen interim BBCA",
    createdBy: budi.id,
  });

  // External Saving (Bonus langsung masuk ke Kantong Sinking Fund + companion INCOME)
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(4),
    type: TransactionType.SAVING,
    amount: 3_000_000,
    categoryId: cat("goal_saving"),
    accountSourceId: null,
    accountDestId: accSinking.id,
    financialTargetId: targetEducation.id,
    note: "Bonus proyek langsung ditabung ke Dana Pendidikan",
    createdBy: budi.id,
  });
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(4),
    type: TransactionType.INCOME,
    amount: 3_000_000,
    categoryId: cat("bonus"),
    accountSourceId: null,
    accountDestId: null,
    note: "[Auto] External saving income: Bonus proyek langsung ditabung ke Dana Pendidikan",
    createdBy: budi.id,
  });

  // Regular Monthly Expenses in M0:
  // Groceries: 2,750,000 / 4,500,000 (61% - Underspending)
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(3),
    type: TransactionType.EXPENSE,
    amount: 1_950_000,
    categoryId: cat("groceries"),
    accountSourceId: accBca.id,
    note: "Belanja bulanan Superindo",
    createdBy: siti.id,
  });
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(8),
    type: TransactionType.EXPENSE,
    amount: 800_000,
    categoryId: cat("groceries"),
    accountSourceId: accGopay.id,
    note: "Sayur segar & buah organik",
    createdBy: siti.id,
  });

  // Household supplies: 520,000 / 800,000 (65% - Underspending)
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(5),
    type: TransactionType.EXPENSE,
    amount: 520_000,
    categoryId: cat("household_supplies"),
    accountSourceId: accGopay.id,
    note: "Perlengkapan rumah & deterjen",
    createdBy: siti.id,
  });

  // Transportation: 1,530,000 / 1,800,000 (85% - BUDGET WARNING >=80%)
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(4),
    type: TransactionType.EXPENSE,
    amount: 950_000,
    categoryId: cat("transportation"),
    accountSourceId: accBca.id,
    isReimbursable: true,
    note: "BBM Pertamax & e-toll dinas luar kota",
    createdBy: budi.id,
  });
  await recordSeedTx({
    memberId: raka.id,
    date: dayInM0(9),
    type: TransactionType.EXPENSE,
    amount: 580_000,
    categoryId: cat("transportation"),
    accountSourceId: accGopay.id,
    note: "GoRide & KRL sekolah Raka",
    createdBy: raka.id,
  });

  // Utilities: 900,000 / 1,200,000 (75%)
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(6),
    type: TransactionType.EXPENSE,
    amount: 900_000,
    categoryId: cat("utilities"),
    accountSourceId: accBca.id,
    note: "Token PLN & tagihan PDAM",
    createdBy: siti.id,
  });

  // Housing: 600,000 / 600,000 (100% - On Track)
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(5),
    type: TransactionType.EXPENSE,
    amount: 600_000,
    categoryId: cat("housing"),
    accountSourceId: accBca.id,
    note: "IPL perumahan bulan ini",
    createdBy: budi.id,
  });

  // School Tuition: 1,800,000 / 1,800,000 (100% - On Track)
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(7),
    type: TransactionType.EXPENSE,
    amount: 1_800_000,
    categoryId: cat("tuition"),
    accountSourceId: accBca.id,
    note: "SPP Raka bulan ini",
    createdBy: budi.id,
  });

  // Parents Allowance: 2,500,000 / 2,500,000 (100% - On Track)
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(5),
    type: TransactionType.EXPENSE,
    amount: 2_500_000,
    categoryId: cat("parents_allowance"),
    accountSourceId: accBca.id,
    note: "Kiriman rutin ayah & ibu",
    createdBy: budi.id,
  });

  // Insurance: 1,250,000 / 1,250,000 (100% - On Track)
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(8),
    type: TransactionType.EXPENSE,
    amount: 1_250_000,
    categoryId: cat("insurance"),
    accountSourceId: accBca.id,
    note: "Premi asuransi kesehatan keluarga",
    createdBy: siti.id,
  });

  // Dining Out: 1,775,000 / 1,500,000 (118.33% - OVER BUDGET!)
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(6),
    type: TransactionType.EXPENSE,
    amount: 850_000,
    categoryId: cat("dining_out"),
    accountSourceId: accBca.id,
    isSplit: true,
    note: "Makan keluarga besar akhir pekan",
    createdBy: siti.id,
  });
  await recordSeedTx({
    memberId: raka.id,
    date: dayInM0(10),
    type: TransactionType.EXPENSE,
    amount: 425_000,
    categoryId: cat("dining_out"),
    accountSourceId: accGopay.id,
    note: "Kopi & makan siang bareng teman",
    createdBy: raka.id,
  });
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(11),
    type: TransactionType.EXPENSE,
    amount: 500_000,
    categoryId: cat("dining_out"),
    accountSourceId: accCash.id,
    note: "Makan malam ulang tahun pernikahan",
    createdBy: budi.id,
  });

  // Entertainment: 249,000 / 600,000 (41.5%)
  await recordSeedTx({
    memberId: raka.id,
    date: dayInM0(7),
    type: TransactionType.EXPENSE,
    amount: 249_000,
    categoryId: cat("entertainment"),
    accountSourceId: accGopay.id,
    note: "Netflix Family & Spotify",
    createdBy: raka.id,
  });

  // Unbudgeted Expense: Home Maintenance (Planned: 0, Actual: 350,000 -> surfaces in Unbudgeted section!)
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(10),
    type: TransactionType.EXPENSE,
    amount: 350_000,
    categoryId: cat("home_maintenance"),
    accountSourceId: accCash.id,
    note: "Cuci 2 unit AC kamar tidur",
    createdBy: budi.id,
  });

  // Event / Project Budget (RAB) Expenses (isolated from regular monthly budget!)
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(6),
    type: TransactionType.EXPENSE,
    amount: 5_850_000,
    categoryId: cat("travel"),
    accountSourceId: accSinking.id,
    eventBudgetId: eventLebaran.id,
    eventBudgetItemId: rabTickets.id,
    note: "Booking tiket pesawat mudik PP (3 pax)",
    createdBy: budi.id,
  });
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(9),
    type: TransactionType.EXPENSE,
    amount: 1_350_000,
    categoryId: cat("gifts"),
    accountSourceId: accSinking.id,
    eventBudgetId: eventLebaran.id,
    eventBudgetItemId: rabHampers.id,
    note: "DP kue kering & hampers lebaran",
    createdBy: siti.id,
  });
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(11),
    type: TransactionType.EXPENSE,
    amount: 1_500_000,
    categoryId: cat("gifts"),
    accountSourceId: accSinking.id,
    eventBudgetId: eventLebaran.id,
    eventBudgetItemId: rabThr.id,
    note: "Tukar uang baru untuk amplop THR",
    createdBy: budi.id,
  });

  // Internal Saving + Transfer with Admin Fee + Balance Adjustment
  await recordSeedTx({
    memberId: budi.id,
    date: dayInM0(3),
    type: TransactionType.SAVING,
    amount: 2_500_000,
    categoryId: cat("emergency_saving"),
    accountSourceId: accBca.id,
    accountDestId: accEmergency.id,
    financialTargetId: targetEmergency.id,
    note: "Alokasi Dana Darurat bulan ini",
    createdBy: budi.id,
  });

  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(4),
    type: TransactionType.TRANSFER,
    amount: 1_500_000,
    accountSourceId: accBca.id,
    accountDestId: accGopay.id,
    note: "Top up GoPay operasional rumah",
    createdBy: siti.id,
  });
  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(4),
    type: TransactionType.EXPENSE,
    amount: 2_500,
    categoryId: cat("household_supplies"),
    accountSourceId: accBca.id,
    note: "Transfer admin fee: Top up GoPay operasional rumah",
    createdBy: siti.id,
  });

  await recordSeedTx({
    memberId: siti.id,
    date: dayInM0(9),
    type: TransactionType.ADJUSTMENT,
    amount: -35_000,
    accountDestId: accCash.id,
    note: "Rekonsiliasi selisih uang receh dompet tunai",
    createdBy: siti.id,
  });

  // 10. Investments (`INVEST` transactions + `Investment` rows + `AssetMarketValue`)
  const recordSeedInvestment = async (input: {
    memberId: string;
    date: Date;
    instrumentType: InvestmentInstrumentType;
    tickerOrName: string;
    action: InvestmentAction;
    units: number;
    unitPrice: number;
    fee: number;
    accountId: string;
    financialTargetId?: string | null;
    note: string;
  }) => {
    const multiplier = input.instrumentType === InvestmentInstrumentType.STOCK ? 100 : 1;
    const gross = input.units * multiplier * input.unitPrice;
    const totalAmount =
      input.action === InvestmentAction.BUY ? gross + input.fee : gross - input.fee;

    const tx = await recordSeedTx({
      memberId: input.memberId,
      date: input.date,
      type: TransactionType.INVEST,
      amount: totalAmount,
      accountSourceId: input.action === InvestmentAction.BUY ? input.accountId : null,
      accountDestId: input.action === InvestmentAction.SELL ? input.accountId : null,
      financialTargetId: input.financialTargetId ?? null,
      note: input.note,
      createdBy: input.memberId,
    });

    await prisma.investment.create({
      data: {
        householdId: household.id,
        transactionId: tx.id,
        instrumentType: input.instrumentType,
        tickerOrName: input.tickerOrName,
        action: input.action,
        units: new Prisma.Decimal(input.units.toFixed(4)),
        unitPrice: dec(input.unitPrice),
        fee: dec(input.fee),
        totalAmount: dec(totalAmount),
        financialTargetId: input.financialTargetId ?? null,
      },
    });
  };

  // BBCA: 15 lots * 100 * 9,200 + 20,700 fee = 13,820,700
  await recordSeedInvestment({
    memberId: budi.id,
    date: utcDate(m2.year, m2.monthIndex, 12),
    instrumentType: InvestmentInstrumentType.STOCK,
    tickerOrName: "BBCA",
    action: InvestmentAction.BUY,
    units: 15,
    unitPrice: 9_200,
    fee: 20_700,
    accountId: accBca.id,
    financialTargetId: targetEducation.id,
    note: "Beli 15 lot saham BBCA untuk dana pendidikan",
  });

  // TLKM: 20 lots * 100 * 3,400 + 10,200 fee = 6,810,200
  await recordSeedInvestment({
    memberId: budi.id,
    date: utcDate(m1.year, m1.monthIndex, 14),
    instrumentType: InvestmentInstrumentType.STOCK,
    tickerOrName: "TLKM",
    action: InvestmentAction.BUY,
    units: 20,
    unitPrice: 3_400,
    fee: 10_200,
    accountId: accMandiriBudi.id,
    note: "Beli 20 lot saham TLKM",
  });

  // Reksadana Pasar Uang: 10,000 units * 1,800 = 18,000,000
  await recordSeedInvestment({
    memberId: siti.id,
    date: utcDate(m1.year, m1.monthIndex, 16),
    instrumentType: InvestmentInstrumentType.REKSADANA,
    tickerOrName: "Sucorinvest Money Market Fund",
    action: InvestmentAction.BUY,
    units: 10_000,
    unitPrice: 1_800,
    fee: 0,
    accountId: accBca.id,
    financialTargetId: targetJapan.id,
    note: "Top up Reksadana Pasar Uang",
  });

  // Emas Digital: 5 gram * 1,420,000 = 7,100,000 (in current month M0 so Savings+Invest ratio is healthy!)
  await recordSeedInvestment({
    memberId: siti.id,
    date: dayInM0(8),
    instrumentType: InvestmentInstrumentType.GOLD_DIGITAL,
    tickerOrName: "Pegadaian Emas Digital",
    action: InvestmentAction.BUY,
    units: 5,
    unitPrice: 1_420_000,
    fee: 15_000,
    accountId: accBca.id,
    financialTargetId: targetEducation.id,
    note: "Nabungkan 5 gram emas digital",
  });

  // Deposito: 1 unit * 20,000,000
  await recordSeedInvestment({
    memberId: budi.id,
    date: utcDate(m2.year, m2.monthIndex, 20),
    instrumentType: InvestmentInstrumentType.DEPOSITO,
    tickerOrName: "Deposito BCA 6 Bulan",
    action: InvestmentAction.BUY,
    units: 1,
    unitPrice: 20_000_000,
    fee: 0,
    accountId: accBca.id,
    note: "Penempatan Deposito BCA 6 bulan",
  });

  // Current Market Values (manual reference prices -> unrealized gain & loss visible in Wealth UI)
  await prisma.assetMarketValue.createMany({
    data: [
      {
        householdId: household.id,
        instrumentType: InvestmentInstrumentType.STOCK,
        tickerOrName: "BBCA",
        currentPrice: dec(9_850), // +7.1% gain
      },
      {
        householdId: household.id,
        instrumentType: InvestmentInstrumentType.STOCK,
        tickerOrName: "TLKM",
        currentPrice: dec(3_150), // -7.3% unrealized loss
      },
      {
        householdId: household.id,
        instrumentType: InvestmentInstrumentType.REKSADANA,
        tickerOrName: "Sucorinvest Money Market Fund",
        currentPrice: dec(1_895),
      },
      {
        householdId: household.id,
        instrumentType: InvestmentInstrumentType.GOLD_DIGITAL,
        tickerOrName: "Pegadaian Emas Digital",
        currentPrice: dec(1_535_000),
      },
      {
        householdId: household.id,
        instrumentType: InvestmentInstrumentType.DEPOSITO,
        tickerOrName: "Deposito BCA 6 Bulan",
        currentPrice: dec(20_000_000),
      },
    ],
  });

  // Apply final synchronized balances to all accounts
  for (const [accountId, opening] of openingBalances.entries()) {
    const finalBalance = opening + (balanceDeltas.get(accountId) ?? 0);
    await prisma.account.update({
      where: { id: accountId },
      data: { balance: dec(finalBalance) },
    });
  }

  // Update Financial Target current amounts cleanly to reflect cumulative progress
  await prisma.financialTarget.update({
    where: { id: targetEmergency.id },
    data: { currentAmount: dec(54_000_000 + 7_500_000 + 900_000) },
  });
  await prisma.financialTarget.update({
    where: { id: targetEducation.id },
    data: { currentAmount: dec(42_500_000 + 3_000_000 + 13_820_700 + 7_115_000) },
  });
  await prisma.financialTarget.update({
    where: { id: targetJapan.id },
    data: { currentAmount: dec(12_000_000 + 3_000_000 + 18_000_000) },
  });

  // 11. Physical Assets (never duplicating liquid accounts/investments)
  await prisma.physicalAsset.createMany({
    data: [
      {
        householdId: household.id,
        assetType: PhysicalAssetType.PROPERTY,
        name: "Rumah Tinggal Bintaro Sektor 9",
        detail: "LT 120m² / LB 95m², SHM atas nama Budi & Siti",
        acquisitionValue: dec(950_000_000),
        currentValue: dec(1_150_000_000),
        annualAppreciationRate: dec("6.00"),
        annualTaxAmount: dec(1_850_000),
        acquiredAt: utcDate(now.getUTCFullYear() - 3, 4, 15),
      },
      {
        householdId: household.id,
        assetType: PhysicalAssetType.VEHICLE,
        name: "Toyota Avanza 1.5 G CVT",
        detail: "Plat B, warna putih mutiara",
        acquisitionValue: dec(265_000_000),
        currentValue: dec(225_000_000),
        annualDepreciationRate: dec("10.00"),
        annualTaxAmount: dec(3_800_000),
        acquiredAt: utcDate(now.getUTCFullYear() - 1, 7, 10),
      },
      {
        householdId: household.id,
        assetType: PhysicalAssetType.PHYSICAL_GOLD,
        name: "Logam Mulia Antam 25 Gram",
        detail: "CertiCard disimpan di safe deposit box",
        acquisitionValue: dec(32_500_000),
        currentValue: dec(38_750_000),
        annualAppreciationRate: dec("8.50"),
        acquiredAt: utcDate(now.getUTCFullYear() - 2, 2, 1),
      },
    ],
  });

  // 12. Recurring Rules (Auto-Post & Confirm-First, including D+1 and D+3 bills)
  await prisma.recurringRule.createMany({
    data: [
      {
        householdId: household.id,
        memberId: budi.id,
        name: "Gaji Bulanan Budi",
        type: TransactionType.INCOME,
        amount: dec(22_000_000),
        categoryId: cat("salary"),
        accountDestId: accBca.id,
        frequency: RecurringFrequency.MONTHLY,
        nextRunDate: utcDate(mNext.year, mNext.monthIndex, 1),
        autoPost: true,
        isActive: true,
        note: "Auto-post setiap tanggal 1",
      },
      {
        householdId: household.id,
        memberId: siti.id,
        name: "Gaji Bulanan Siti",
        type: TransactionType.INCOME,
        amount: dec(14_000_000),
        categoryId: cat("salary"),
        accountDestId: accBca.id,
        frequency: RecurringFrequency.MONTHLY,
        nextRunDate: utcDate(mNext.year, mNext.monthIndex, 2),
        autoPost: true,
        isActive: true,
      },
      {
        householdId: household.id,
        memberId: budi.id,
        name: "Tagihan Internet Biznet Home",
        type: TransactionType.EXPENSE,
        amount: dec(525_000),
        categoryId: cat("internet"),
        accountSourceId: accBca.id,
        frequency: RecurringFrequency.MONTHLY,
        nextRunDate: addUtcDays(now, 1), // D+1 bill reminder candidate
        autoPost: false,
        isActive: true,
        note: "Konfirmasi sebelum dibayar",
      },
      {
        householdId: household.id,
        memberId: siti.id,
        name: "Token Listrik & PDAM",
        type: TransactionType.EXPENSE,
        amount: dec(1_100_000),
        categoryId: cat("utilities"),
        accountSourceId: accBca.id,
        frequency: RecurringFrequency.MONTHLY,
        nextRunDate: addUtcDays(now, 3), // D+3 bill reminder candidate
        autoPost: false,
        isActive: true,
      },
      {
        householdId: household.id,
        memberId: budi.id,
        name: "Tabungan Rutin Dana Darurat",
        type: TransactionType.SAVING,
        amount: dec(2_500_000),
        categoryId: cat("emergency_saving"),
        accountSourceId: accBca.id,
        accountDestId: accEmergency.id,
        frequency: RecurringFrequency.MONTHLY,
        nextRunDate: utcDate(mNext.year, mNext.monthIndex, 3),
        autoPost: true,
        isActive: true,
      },
    ],
  });

  // 13. Notifications Inbox (mix of unread & read across all 5 NotificationTypes)
  const d1Iso = addUtcDays(now, 1).toISOString().slice(0, 10);
  await prisma.notification.createMany({
    data: [
      {
        householdId: household.id,
        memberId: budi.id,
        type: NotificationType.OVER_BUDGET,
        title: "Over budget: Dining Out",
        message: `Dining Out exceeded its ${m0.periodYm} budget (118.33% used, over by IDR 275000.00).`,
        metadata: {
          idempotencyKey: `budget_alert:${m0.periodYm}:${cat("dining_out")}:OVER_BUDGET`,
          periodYm: m0.periodYm,
          categoryId: cat("dining_out"),
          categoryName: "Dining Out",
          plannedAmount: "1500000.00",
          actualAmount: "1775000.00",
          overBudgetAmount: "275000.00",
          utilizationPercent: 118.33,
        },
        isRead: false,
        sentAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      },
      {
        householdId: household.id,
        memberId: budi.id,
        type: NotificationType.BUDGET_WARNING,
        title: "Budget warning (80%+): Transportation",
        message: `Transportation has reached 85.00% of its ${m0.periodYm} budget (IDR 270000.00 remaining).`,
        metadata: {
          idempotencyKey: `budget_alert:${m0.periodYm}:${cat("transportation")}:BUDGET_WARNING`,
          periodYm: m0.periodYm,
          categoryId: cat("transportation"),
          categoryName: "Transportation",
          plannedAmount: "1800000.00",
          actualAmount: "1530000.00",
          remainingAmount: "270000.00",
          utilizationPercent: 85,
        },
        isRead: false,
        sentAt: new Date(now.getTime() - 6 * 60 * 60 * 1000),
      },
      {
        householdId: household.id,
        memberId: budi.id,
        type: NotificationType.BILL_DUE,
        title: "Bill due tomorrow (D-1): Tagihan Kartu Kredit Bulanan (#1/1)",
        message: `Tagihan Kartu Kredit Bulanan (#1/1) (IDR 3200000.00) is due on ${d1Iso}.`,
        metadata: {
          idempotencyKey: `bill_due:LOAN_INSTALLMENT:${ccFullLoan.id}:${d1Iso}:D_1`,
          sourceType: "LOAN_INSTALLMENT",
          window: "D_1",
          dueDate: d1Iso,
          amount: "3200000.00",
        },
        isRead: false,
        sentAt: new Date(now.getTime() - 8 * 60 * 60 * 1000),
      },
      {
        householdId: household.id,
        memberId: budi.id,
        type: NotificationType.RECURRING_REMINDER,
        title: "Confirm recurring transaction: Tagihan Internet Biznet Home",
        message: `Scheduled EXPENSE "Tagihan Internet Biznet Home" (525000.00) is due on ${d1Iso}. Confirm to record it.`,
        metadata: {
          scheduledRunDate: addUtcDays(now, 1).toISOString(),
          amount: "525000.00",
          type: "EXPENSE",
        },
        isRead: false,
        sentAt: new Date(now.getTime() - 12 * 60 * 60 * 1000),
      },
      {
        householdId: household.id,
        memberId: budi.id,
        type: NotificationType.WEEKLY_DIGEST,
        title: "Weekly Financial Digest",
        message: "Ringkasan pengeluaran minggu ini, sisa budget utama, dan tagihan mendatang sudah tersedia.",
        metadata: {
          periodYm: m0.periodYm,
          currency: "IDR",
        },
        isRead: true,
        sentAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
      },
      // Mirror relevant notifications for Siti (unrestricted spouse) and Raka (restricted to Dining Out/Transportation)
      {
        householdId: household.id,
        memberId: siti.id,
        type: NotificationType.OVER_BUDGET,
        title: "Over budget: Dining Out",
        message: `Dining Out exceeded its ${m0.periodYm} budget (118.33% used, over by IDR 275000.00).`,
        metadata: {
          idempotencyKey: `budget_alert:${m0.periodYm}:${cat("dining_out")}:OVER_BUDGET`,
          periodYm: m0.periodYm,
          categoryId: cat("dining_out"),
          utilizationPercent: 118.33,
        },
        isRead: false,
        sentAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      },
      {
        householdId: household.id,
        memberId: raka.id,
        type: NotificationType.OVER_BUDGET,
        title: "Over budget: Dining Out",
        message: `Dining Out exceeded its ${m0.periodYm} budget (118.33% used, over by IDR 275000.00).`,
        metadata: {
          idempotencyKey: `budget_alert:${m0.periodYm}:${cat("dining_out")}:OVER_BUDGET`,
          periodYm: m0.periodYm,
          categoryId: cat("dining_out"),
          utilizationPercent: 118.33,
        },
        isRead: false,
        sentAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      },
    ],
  });

  return { household, budi, siti, raka };
}

async function seedSantosoHousehold(passwordHash: string, now: Date) {
  const household = await prisma.household.create({
    data: {
      name: "Keluarga Santoso (Tenant B)",
      baseCurrency: "IDR",
    },
  });

  const andi = await prisma.householdMember.create({
    data: {
      householdId: household.id,
      name: "Andi Santoso",
      email: "andi@santoso.family",
      passwordHash,
      role: MemberRole.OWNER,
      isActive: true,
    },
  });

  await prisma.memberPermission.create({
    data: {
      householdId: household.id,
      memberId: andi.id,
      allowedMenus: ALL_MENUS,
      visibleMemberIds: [andi.id],
      isCategoryRestricted: false,
      allowedCategoryIds: [],
    },
  });

  const bank = await prisma.account.create({
    data: {
      householdId: household.id,
      ownerMemberId: andi.id,
      name: "BRI Utama Santoso",
      type: AccountType.BANK,
      isShared: true,
      balance: dec(12_000_000),
    },
  });

  const salaryCat = await prisma.category.create({
    data: {
      householdId: household.id,
      type: CategoryType.INCOME,
      incomeClass: IncomeClass.ACTIVE,
      name: "Salary",
    },
  });

  await prisma.transaction.create({
    data: {
      householdId: household.id,
      memberId: andi.id,
      date: now,
      periodYm: formatPeriodYm(now),
      type: TransactionType.INCOME,
      amount: dec(12_000_000),
      categoryId: salaryCat.id,
      accountDestId: bank.id,
      note: "Gaji bulanan Andi (Tenant B isolation check)",
      createdBy: andi.id,
    },
  });

  return { household, andi };
}

async function main() {
  const now = new Date();
  console.log("🌱 Seeding MSFinance demo data...");

  // Clean ONLY existing demo households (idempotent & safe for non-demo user data)
  const existingDemoMembers = await prisma.householdMember.findMany({
    where: { email: { in: DEMO_HOUSEHOLD_EMAILS } },
    select: { householdId: true },
  });
  const demoHouseholdIds = Array.from(
    new Set(existingDemoMembers.map((m) => m.householdId)),
  );
  if (demoHouseholdIds.length > 0) {
    await prisma.household.deleteMany({
      where: { id: { in: demoHouseholdIds } },
    });
    console.log(
      `♻️  Cleaned ${demoHouseholdIds.length} existing demo household(s) before re-seeding.`,
    );
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const pratama = await seedPratamaHousehold(passwordHash, now);
  const santoso = await seedSantosoHousehold(passwordHash, now);

  console.log("✅ Seed completed successfully!\n");
  console.log("Demo Accounts (Password for all: Password123!):");
  console.log(
    `  1. [OWNER]               ${pratama.budi.email}  (${pratama.household.name})`,
  );
  console.log(
    `  2. [MEMBER - Full]       ${pratama.siti.email}  (${pratama.household.name})`,
  );
  console.log(
    `  3. [MEMBER - Restricted] ${pratama.raka.email}  (${pratama.household.name})`,
  );
  console.log(
    `  4. [OWNER - Tenant B]    ${santoso.andi.email}  (${santoso.household.name})`,
  );
}

main()
  .catch((error) => {
    console.error("❌ Failed to seed database:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
