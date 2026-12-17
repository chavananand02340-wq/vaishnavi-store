"use client";

import { supabase } from "@/services/supabase/browser";
import { AppError, unwrap } from "@/lib/errors";
import type { MoneyMode } from "@/lib/pos";

/** Udhaar (customer khata): balances, statements, money received, owner corrections. */

export type CustomerRow = {
  id: string;
  name: string;
  phone: string;
  address: string | null;
  credit_limit_paise: number | null;
  notes: string | null;
  balance_paise: number;
  last_at: string | null;
  last_payment_at: string | null;
};
export type CustomerList = { total: number; due_paise: number; due_customers: number; rows: CustomerRow[] };
export type CustomerFilter = "due" | "all" | "advance";

export type LedgerEntry = {
  id: number;
  kind: "sale" | "payment" | "opening" | "adjust";
  amount_paise: number;
  mode: MoneyMode | null;
  bill_id: string | null;
  bill_no: number | null;
  note: string | null;
  at: string;
  status: "done" | "cancelled";
  cancel_reason: string | null;
  running_paise: number | null;
};
export type Statement = Omit<CustomerRow, "last_at" | "last_payment_at"> & { entries: LedgerEntry[] };

type Result = { ok: boolean; message?: string; balance_paise?: number; id?: string };
const check = (r: Result, fallback: string) => {
  if (!r?.ok) throw new AppError("invalid", r?.message ?? fallback);
  return r;
};

export async function listCustomers(query: string, filter: CustomerFilter, offset = 0, limit = 50): Promise<CustomerList> {
  return unwrap(await supabase().rpc("pos_customers", { p_query: query || null, p_filter: filter, p_offset: offset, p_limit: limit }), "Couldn't load customers.") as CustomerList;
}

export async function getStatement(customerId: string): Promise<Statement> {
  const s = unwrap(await supabase().rpc("pos_customer_statement", { p_customer: customerId }), "Couldn't load the khata.") as Statement | null;
  if (!s) throw new AppError("not_found", "Customer not found.");
  return s;
}

/** Money received. `key` makes a double tap / retry count once. Returns the new balance. */
export async function receivePayment(key: string, customerId: string, amountPaise: number, mode: MoneyMode, note: string): Promise<number> {
  const r = check(
    unwrap(await supabase().rpc("pos_receive_payment", { p_key: key, p_customer: customerId, p_amount_paise: amountPaise, p_mode: mode, p_note: note || null }), "Couldn't save. Check internet and try again (it won't be counted twice).") as Result,
    "Couldn't save the payment.",
  );
  return Number(r.balance_paise ?? 0);
}

/** Owner: opening balance (from the old register) or a correction; amount + = owes more. */
export async function addLedgerEntry(key: string, customerId: string, kind: "opening" | "adjust", amountPaise: number, note: string): Promise<number> {
  const r = check(
    unwrap(await supabase().rpc("pos_ledger_entry", { p_key: key, p_customer: customerId, p_kind: kind, p_amount_paise: amountPaise, p_note: note || null }), "Couldn't save.") as Result,
    "Couldn't save.",
  );
  return Number(r.balance_paise ?? 0);
}

export async function cancelLedgerEntry(id: number, reason: string): Promise<void> {
  check(unwrap(await supabase().rpc("pos_cancel_ledger_entry", { p_id: id, p_reason: reason }), "Couldn't cancel.") as Result, "Couldn't cancel.");
}

export async function saveCustomer(c: { id: string | null; name: string; phone: string; address: string; creditLimit: number | null; notes: string }): Promise<string> {
  const r = check(
    unwrap(
      await supabase().rpc("pos_save_customer", { p_id: c.id, p_name: c.name, p_phone: c.phone, p_address: c.address || null, p_credit_limit_paise: c.creditLimit, p_notes: c.notes || null }),
      "Couldn't save the customer.",
    ) as Result,
    "Couldn't save the customer.",
  );
  return r.id ?? c.id ?? "";
}
