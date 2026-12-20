import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Printer, ShoppingCart } from 'lucide-react';
import type { PaymentMethod } from '../types/vendtrack.ts';
import { apiRequest, formatPhp } from '../lib/api.ts';

interface ShopMachine {
  machine_id: number;
  serial_no: string;
  machine_type: string;
  site_name: string;
  address: string;
  total_slots: number;
  slots_in_stock: number;
}

interface ShopSlot {
  slot_no: number;
  product_id: number;
  product_name: string;
  category_name: string;
  unit_price: number;
  quantity: number;
  sold_out: boolean;
}

interface Receipt {
  sale_id: number;
  sale_datetime: string;
  machine_serial: string;
  slot_no: number;
  product_name: string;
  quantity: number;
  unit_price: number;
  total: number;
  payment_method: PaymentMethod;
  remaining_in_slot: number;
}

const METHODS: PaymentMethod[] = ['GCash', 'Cash', 'Coin', 'Card'];

export function ShopView() {
  const [machines, setMachines] = useState<ShopMachine[] | null>(null);
  const [machineId, setMachineId] = useState<number | null>(null);
  const [slots, setSlots] = useState<ShopSlot[]>([]);
  const [selected, setSelected] = useState<ShopSlot | null>(null);
  const [qty, setQty] = useState(1);
  const [method, setMethod] = useState<PaymentMethod>('GCash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  useEffect(() => {
    apiRequest<ShopMachine[]>('/api/shop/machines')
      .then(setMachines)
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load machines.'));
  }, []);

  const loadSlots = useCallback(async (id: number) => {
    try {
      setSlots(await apiRequest<ShopSlot[]>(`/api/shop/machines/${id}/slots`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load slots.');
    }
  }, []);

  function pickMachine(id: number) {
    setMachineId(id);
    setSelected(null);
    setReceipt(null);
    setError(null);
    setQty(1);
    loadSlots(id);
  }

  function pickSlot(slot: ShopSlot) {
    if (slot.sold_out) return;
    setSelected(slot);
    setQty(1);
    setError(null);
  }

  async function buy() {
    if (!selected || machineId === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<Receipt>('/api/shop/purchase', {
        method: 'POST',
        body: { machine_id: machineId, slot_no: selected.slot_no, quantity: qty, payment_method: method },
      });
      setReceipt(r);
      setSelected(null);
      await loadSlots(machineId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Purchase failed.');
      if (machineId !== null) loadSlots(machineId);
    } finally {
      setBusy(false);
    }
  }

  const machine = machines?.find((m) => m.machine_id === machineId) ?? null;
  const total = selected ? selected.unit_price * qty : 0;

  return (
    <div className="min-h-screen bg-[#F4F7F6]">
      <header className="dot-matrix-bg text-white px-6 py-5 print:hidden">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <div className="text-lg font-bold tracking-tight">VendTrack</div>
            <div className="text-xs text-[#99F6E4]/80">Pick a machine, choose a slot, and buy</div>
          </div>
          <a href="/" className="text-xs text-slate-200 hover:text-white underline underline-offset-2">
            Staff sign-in
          </a>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-6 space-y-6">
        {error && (
          <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-medium text-red-700 print:hidden">
            {error}
          </div>
        )}

        {receipt && (
          <div className="bg-white rounded-xl border border-[#99F6E4] p-6 space-y-3" id="receipt">
            <div className="flex items-center gap-2 text-[#0F766E] font-semibold text-sm">
              <CheckCircle2 className="w-5 h-5" />
              Purchase complete. Collect your item from the tray.
            </div>
            <div className="text-xs text-slate-600 font-mono tabular-nums space-y-1">
              <div>Receipt #{receipt.sale_id} · {receipt.sale_datetime.replace('T', ' ')}</div>
              <div>Machine {receipt.machine_serial} · Slot {receipt.slot_no}</div>
              <div>{receipt.product_name} × {receipt.quantity} @ {formatPhp(receipt.unit_price)}</div>
              <div>Paid by {receipt.payment_method}</div>
              <div className="text-sm font-semibold text-slate-900">Total {formatPhp(receipt.total)}</div>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="print:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save receipt as PDF
            </button>
          </div>
        )}

        {!machine ? (
          <section className="print:hidden">
            <h1 className="text-base font-semibold text-slate-900 mb-3">Choose a vending machine</h1>
            {machines === null ? (
              <div className="text-sm text-slate-500">Loading machines...</div>
            ) : machines.length === 0 ? (
              <div className="text-sm text-slate-500">No machines are available right now.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {machines.map((m) => (
                  <button
                    key={m.machine_id}
                    type="button"
                    onClick={() => pickMachine(m.machine_id)}
                    className="text-left bg-white rounded-xl border border-slate-200 p-5 hover:border-[#0F766E] transition-colors cursor-pointer"
                  >
                    <div className="text-sm font-semibold text-slate-900">{m.site_name}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{m.address}</div>
                    <div className="mt-3 flex items-center justify-between text-xs">
                      <span className="font-mono text-[#0F766E]">{m.serial_no} · {m.machine_type}</span>
                      <span className="text-slate-600">{m.slots_in_stock}/{m.total_slots} slots in stock</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : (
          <section className="space-y-4 print:hidden">
            <button
              type="button"
              onClick={() => { setMachineId(null); setSelected(null); setSlots([]); }}
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> All machines
            </button>
            <div>
              <h1 className="text-base font-semibold text-slate-900">{machine.site_name}</h1>
              <p className="text-xs text-slate-500">{machine.serial_no} · tap a slot to buy</p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {slots.map((slot) => {
                const active = selected?.slot_no === slot.slot_no;
                return (
                  <button
                    key={slot.slot_no}
                    type="button"
                    disabled={slot.sold_out}
                    onClick={() => pickSlot(slot)}
                    className={`text-left rounded-xl border p-4 transition-colors ${
                      slot.sold_out
                        ? 'bg-slate-100 border-slate-200 opacity-60 cursor-not-allowed'
                        : active
                          ? 'bg-[#ECFDF9] border-[#0F766E] cursor-pointer'
                          : 'bg-white border-slate-200 hover:border-[#0F766E] cursor-pointer'
                    }`}
                  >
                    <div className="font-mono text-[11px] text-slate-400">Slot {slot.slot_no}</div>
                    <div className="mt-1 text-sm font-semibold text-slate-900 leading-snug">{slot.product_name}</div>
                    <div className="text-[11px] text-slate-500">{slot.category_name}</div>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold tabular-nums">{formatPhp(slot.unit_price)}</span>
                      <span className={slot.sold_out ? 'text-red-600 font-medium' : 'text-slate-500'}>
                        {slot.sold_out ? 'Sold out' : `${slot.quantity} left`}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {selected && (
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                <div className="text-sm font-semibold text-slate-900">
                  Slot {selected.slot_no}: {selected.product_name}
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="text-xs text-slate-700">
                    Quantity
                    <input
                      type="number"
                      min={1}
                      max={Math.min(10, selected.quantity)}
                      value={qty}
                      onChange={(e) => setQty(Math.max(1, Math.min(Number(e.target.value) || 1, selected.quantity, 10)))}
                      className="ml-2 w-16 h-9 px-2 rounded-lg border border-slate-200 text-xs font-mono text-center tabular-nums"
                    />
                  </label>
                  <div className="flex gap-1.5">
                    {METHODS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMethod(m)}
                        className={`h-9 px-3 rounded-lg border text-xs font-medium cursor-pointer ${
                          method === m
                            ? 'border-[#0F766E] bg-[#ECFDF9] text-[#072E28]'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={buy}
                  disabled={busy}
                  className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  <ShoppingCart className="w-4 h-4" />
                  {busy ? 'Processing...' : `Buy for ${formatPhp(total)}`}
                </button>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
