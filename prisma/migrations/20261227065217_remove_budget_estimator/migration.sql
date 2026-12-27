/*
  Warnings:

  - You are about to drop the `budget_estimators` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "budget_estimators" DROP CONSTRAINT "budget_estimators_category_id_fkey";

-- DropForeignKey
ALTER TABLE "budget_estimators" DROP CONSTRAINT "budget_estimators_household_id_fkey";

-- DropTable
DROP TABLE "budget_estimators";
