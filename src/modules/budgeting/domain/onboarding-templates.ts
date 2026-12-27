export const ONBOARDING_PRESET_KEYS = [
  "NEWLYWED_COUPLE",
  "FAMILY_WITH_CHILDREN",
  "SANDWICH_GENERATION",
] as const;

export type OnboardingPresetKey = (typeof ONBOARDING_PRESET_KEYS)[number];

export type CategoryType = "INCOME" | "EXPENSE";
export type IncomeClass = "ACTIVE" | "PASSIVE";

export interface PresetIncomeCategory {
  name: string;
  incomeClass: IncomeClass;
  description?: string;
}

export interface PresetExpenseSubCategory {
  name: string;
  description?: string;
  isSinkingFund?: boolean;
}

export interface PresetExpenseGroup {
  name: string;
  description?: string;
  children: readonly PresetExpenseSubCategory[];
}

export interface OnboardingPresetDefinition {
  key: OnboardingPresetKey;
  label: string;
  description: string;
  incomeCategories: readonly PresetIncomeCategory[];
  expenseGroups: readonly PresetExpenseGroup[];
}

const BASE_INCOME_CATEGORIES: readonly PresetIncomeCategory[] = [
  { name: "Salary", incomeClass: "ACTIVE", description: "Monthly salary or wages" },
  {
    name: "Allowance / Bonus",
    incomeClass: "ACTIVE",
    description: "THR, bonuses, or work allowances",
  },
  {
    name: "Business / Freelance",
    incomeClass: "ACTIVE",
    description: "Side business or freelance earnings",
  },
  {
    name: "Dividends",
    incomeClass: "PASSIVE",
    description: "Stock or mutual fund dividends",
  },
  {
    name: "Interest",
    incomeClass: "PASSIVE",
    description: "Bank savings, deposito, or bond interest",
  },
  {
    name: "Rental Income",
    incomeClass: "PASSIVE",
    description: "Property or asset rental income",
  },
];

const BASE_EXPENSE_GROUPS: readonly PresetExpenseGroup[] = [
  {
    name: "Needs",
    description: "Essential daily living expenses",
    children: [
      { name: "Groceries", description: "Food, ingredients, and daily staples" },
      {
        name: "Household Supplies",
        description: "Cleaning, toiletries, and home essentials",
      },
      {
        name: "Transportation",
        description: "Fuel, commuting, ride-hailing, and tolls",
      },
      {
        name: "Health & Medical",
        description: "Clinic visits, medicine, and wellness",
      },
    ],
  },
  {
    name: "Bills / Installments",
    description: "Recurring monthly bills and obligations",
    children: [
      { name: "Electricity & Water", description: "PLN and PDAM utilities" },
      { name: "Internet & Mobile", description: "Home WiFi and mobile plans" },
      { name: "Housing / Rent", description: "Rent, IPL, or housing upkeep" },
      { name: "Insurance", description: "Health, life, or BPJS premiums" },
    ],
  },
  {
    name: "Occasional Expense",
    description: "Periodic and annual planned expenses",
    children: [
      {
        name: "Vehicle Tax",
        description: "Annual STNK and vehicle service",
        isSinkingFund: true,
      },
      {
        name: "Home Maintenance",
        description: "Repairs and periodic servicing",
        isSinkingFund: true,
      },
      {
        name: "Gifts & Celebrations",
        description: "Holidays, weddings, and birthdays",
        isSinkingFund: true,
      },
    ],
  },
  {
    name: "Wants",
    description: "Lifestyle and discretionary spending",
    children: [
      { name: "Dining Out", description: "Restaurants, cafes, and delivery" },
      { name: "Entertainment", description: "Streaming, movies, and hobbies" },
      { name: "Shopping & Lifestyle", description: "Clothing and personal items" },
      {
        name: "Travel & Vacation",
        description: "Holiday trips and staycations",
        isSinkingFund: true,
      },
    ],
  },
  {
    name: "Savings",
    description: "Planned savings and wealth building allocations",
    children: [
      { name: "Emergency Fund", description: "Household emergency buffer" },
      { name: "Investments", description: "Recurring investment allocations" },
      { name: "Goal Savings", description: "Mid-to-long-term financial goals" },
    ],
  },
];

const CHILD_CARE_EXPENSE_GROUP: PresetExpenseGroup = {
  name: "Child Care & Education",
  description: "Children's daily care, supplies, and schooling",
  children: [
    {
      name: "Child Care & Babysitter",
      description: "Daycare or caregiver expenses",
    },
    {
      name: "Baby & Kids Supplies",
      description: "Diapers, milk, clothing, and kids needs",
    },
    {
      name: "School Tuition",
      description: "Monthly SPP and semesterly tuition fees",
      isSinkingFund: true,
    },
    {
      name: "Extracurricular & Books",
      description: "Courses, books, and school activities",
    },
    {
      name: "Kids Health & Pediatric",
      description: "Immunizations and pediatric checkups",
    },
  ],
};

const FAMILY_SUPPORT_EXPENSE_GROUP: PresetExpenseGroup = {
  name: "Family Support",
  description: "Financial support for parents and extended family",
  children: [
    {
      name: "Parents Allowance",
      description: "Regular monthly support for parents",
    },
    {
      name: "Parents Insurance / BPJS",
      description: "Parents' health insurance and BPJS premiums",
    },
    {
      name: "Parents Medical & Care",
      description: "Parents' checkups, medicine, and care",
    },
    {
      name: "Sibling Allowance",
      description: "Monthly support for younger siblings",
    },
    {
      name: "Family Tuition / Housing",
      description: "Extended family education or housing support",
      isSinkingFund: true,
    },
  ],
};

const PRESET_REGISTRY: Record<OnboardingPresetKey, OnboardingPresetDefinition> =
  {
    NEWLYWED_COUPLE: {
      key: "NEWLYWED_COUPLE",
      label: "Newlywed / Couple",
      description:
        "Balanced starter categories covering Needs, Bills, Occasional Expenses, Wants, and Savings.",
      incomeCategories: BASE_INCOME_CATEGORIES,
      expenseGroups: BASE_EXPENSE_GROUPS,
    },
    FAMILY_WITH_CHILDREN: {
      key: "FAMILY_WITH_CHILDREN",
      label: "Family with Children",
      description:
        "Extends the couple template with dedicated Child Care & Education categories.",
      incomeCategories: BASE_INCOME_CATEGORIES,
      expenseGroups: [...BASE_EXPENSE_GROUPS, CHILD_CARE_EXPENSE_GROUP],
    },
    SANDWICH_GENERATION: {
      key: "SANDWICH_GENERATION",
      label: "Sandwich Generation",
      description:
        "Complete household template including Child Care & Education and a dedicated Family Support group.",
      incomeCategories: BASE_INCOME_CATEGORIES,
      expenseGroups: [
        ...BASE_EXPENSE_GROUPS,
        CHILD_CARE_EXPENSE_GROUP,
        FAMILY_SUPPORT_EXPENSE_GROUP,
      ],
    },
  };

export function getOnboardingPreset(
  presetKey: OnboardingPresetKey,
): OnboardingPresetDefinition {
  return PRESET_REGISTRY[presetKey];
}

export function listOnboardingPresets(): OnboardingPresetDefinition[] {
  return ONBOARDING_PRESET_KEYS.map((key) => PRESET_REGISTRY[key]);
}

export function countPresetCategories(preset: OnboardingPresetDefinition): {
  incomeCount: number;
  mainExpenseCount: number;
  subExpenseCount: number;
  totalCount: number;
} {
  const incomeCount = preset.incomeCategories.length;
  const mainExpenseCount = preset.expenseGroups.length;
  const subExpenseCount = preset.expenseGroups.reduce(
    (sum, group) => sum + group.children.length,
    0,
  );
  return {
    incomeCount,
    mainExpenseCount,
    subExpenseCount,
    totalCount: incomeCount + mainExpenseCount + subExpenseCount,
  };
}
