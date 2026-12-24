import { SupplierId } from "@/domain/suppliers/valueObjects/supplierId.valueObject";
import { CompanyId } from "@/domain/companies/valueObjects/companyId.valueObject";

/** Stored name of each company's default supplier. Clients translate it from `isAnonymous`. */
export const ANONYMOUS_SUPPLIER_NAME = "Proveedor anónimo";

export class Supplier {
  private props: SupplierProps;
  
  constructor(props: SupplierConstructorProps) {
    this.props = {
      id: SupplierId.create(props.id),
      name: props.name,
      companyId: CompanyId.create(props.companyId),
      isAnonymous: props.isAnonymous ?? false,
      createdAt: new Date(props.createdAt),
      updatedAt: new Date(props.updatedAt),
    };
  }

  get id() { return this.props.id.value; }
  get name() { return this.props.name; }
  get companyId() { return this.props.companyId.value; }
  get isAnonymous() { return this.props.isAnonymous; }
  get createdAt() { return this.props.createdAt; }
  get updatedAt() { return this.props.updatedAt; }
}

export interface SupplierProps {
  id: SupplierId;
  name: string;
  companyId: CompanyId;
  isAnonymous: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SupplierConstructorProps {
  id: string;
  name: string;
  companyId: string;
  isAnonymous?: boolean;
  createdAt: string;
  updatedAt: string;
}
