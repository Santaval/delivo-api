import { ICreditRepository } from "@/domain/credits/repositories/ICreditRepository";
import { ISupplierRepository } from "@/domain/suppliers/repositories/ISupplierRepository";
import { ICompanyRepository } from "../repositories/ICompanyRepository";

/**
 * Creating an organization must also add its owner membership, grant its welcome
 * credits and create its anonymous supplier. All of it happens in one transaction so a
 * company can never exist without a credit balance or an anonymous supplier.
 */
export interface ICompanyCreationUnitOfWork {
  runInTransaction<T>(work: (context: ICompanyCreationContext) => Promise<T>): Promise<T>;
}

export interface ICompanyCreationContext {
  getCompanyRepository(): ICompanyRepository;
  getCreditRepository(): ICreditRepository;
  getSupplierRepository(): ISupplierRepository;
}
