import React, { useMemo, useState } from 'react';
import { CheckCircle2, Circle, Plus, ShoppingBasket, Trash2 } from 'lucide-react';
import type { GroceryCategory, Partnership, ShoppingItem } from '../types';
import {
  addShoppingItem,
  clearCheckedShoppingItems,
  deleteShoppingItem,
  toggleShoppingItemChecked,
} from '../services/firestoreService';
import { SharedBadge } from './SharedBadge';

interface SharedGroceryListProps {
  partnership: Partnership | null;
  uid: string;
  myDisplayName: string;
  partnerFirstName: string | null;
  shoppingItems: ShoppingItem[];
  isOnline: boolean;
  onGoToPlans?: () => void;
}

const GROCERY_CATEGORIES: Array<{ value: GroceryCategory; label: string }> = [
  { value: 'produce', label: 'Fruit & veg' },
  { value: 'dairy', label: 'Dairy & fridge' },
  { value: 'pantry', label: 'Pantry' },
  { value: 'household', label: 'Household' },
  { value: 'pharmacy', label: 'Pharmacy' },
  { value: 'other', label: 'Other' },
];

const QUICK_STAPLES: Array<{ name: string; category: GroceryCategory }> = [
  { name: 'Milk', category: 'dairy' },
  { name: 'Eggs', category: 'dairy' },
  { name: 'Bread', category: 'pantry' },
  { name: 'Coffee', category: 'pantry' },
  { name: 'Fruit', category: 'produce' },
  { name: 'Bin bags', category: 'household' },
];

export const SharedGroceryList: React.FC<SharedGroceryListProps> = ({
  partnership,
  uid,
  myDisplayName,
  partnerFirstName,
  shoppingItems,
  isOnline,
  onGoToPlans,
}) => {
  const [itemName, setItemName] = useState('');
  const [itemQty, setItemQty] = useState('');
  const [itemCat, setItemCat] = useState<GroceryCategory>('produce');
  const [adding, setAdding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const myFirstName = myDisplayName.trim().split(/\s+/)[0] || 'Me';

  const unchecked = useMemo(
    () => shoppingItems.filter((item) => !item.checked),
    [shoppingItems]
  );
  const checked = useMemo(
    () => shoppingItems.filter((item) => item.checked),
    [shoppingItems]
  );

  const groupedUnchecked = useMemo(() => {
    const groups: Array<{ category: GroceryCategory; label: string; items: ShoppingItem[] }> = [];
    for (const cat of GROCERY_CATEGORIES) {
      const items = unchecked
        .filter((i) => i.category === cat.value)
        .sort((a, b) => a.name.localeCompare(b.name));
      if (items.length > 0) {
        groups.push({ category: cat.value, label: cat.label, items });
      }
    }
    return groups;
  }, [unchecked]);

  if (!partnership) {
    return (
      <section className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-6 text-center space-y-3">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-500/12 text-teal-600 dark:text-teal-300">
          <ShoppingBasket className="h-5 w-5" />
        </div>
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
          Shared grocery list
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
          Link with a partner to share one live grocery list with instant tick-off.
        </p>
        {onGoToPlans && (
          <button
            type="button"
            onClick={onGoToPlans}
            className="tap-press min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold cursor-pointer"
          >
            Link partner
          </button>
        )}
      </section>
    );
  }

  const pairId = partnership.pairId;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim() || !isOnline) return;
    setAdding(true);
    setErrorMsg(null);
    try {
      await addShoppingItem(pairId, uid, myFirstName, {
        name: itemName.trim(),
        quantity: itemQty.trim(),
        category: itemCat,
      });
      setItemName('');
      setItemQty('');
    } catch {
      setErrorMsg('Could not add item. Check your connection or partner link.');
    } finally {
      setAdding(false);
    }
  };

  const handleQuickAdd = async (staple: { name: string; category: GroceryCategory }) => {
    if (!isOnline) return;
    setErrorMsg(null);
    try {
      await addShoppingItem(pairId, uid, myFirstName, {
        name: staple.name,
        quantity: '',
        category: staple.category,
      });
    } catch {
      setErrorMsg('Could not add item right now.');
    }
  };

  return (
    <section
      aria-label="Shared grocery list"
      className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0F1A2E]/95 p-5 sm:p-6 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Groceries
          </h2>
          <SharedBadge label={partnerFirstName ? `Shared · ${partnerFirstName}` : 'Shared'} />
        </div>
        <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">
          {unchecked.length} to buy
        </span>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      <form onSubmit={(e) => void handleAdd(e)} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={itemName}
          onChange={(e) => setItemName(e.target.value)}
          maxLength={100}
          placeholder="Add item…"
          aria-label="Grocery item name"
          className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
        />
        <input
          type="text"
          value={itemQty}
          onChange={(e) => setItemQty(e.target.value)}
          maxLength={30}
          placeholder="Qty"
          aria-label="Quantity"
          className="min-h-[44px] sm:w-24 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
        />
        <select
          value={itemCat}
          onChange={(e) => setItemCat(e.target.value as GroceryCategory)}
          aria-label="Aisle"
          className="min-h-[44px] sm:w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-[#081020] dark:text-white"
        >
          {GROCERY_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={adding || !isOnline || !itemName.trim()}
          className="tap-press flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>Add</span>
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5">
        {QUICK_STAPLES.map((staple) => (
          <button
            key={staple.name}
            type="button"
            disabled={!isOnline}
            onClick={() => void handleQuickAdd(staple)}
            className="tap-press min-h-[34px] rounded-xl bg-slate-100 hover:bg-teal-500/15 px-2.5 text-xs font-medium text-slate-700 hover:text-teal-700 dark:bg-[#15233D] dark:text-slate-200 dark:hover:text-teal-300 cursor-pointer disabled:opacity-40"
          >
            + {staple.name}
          </button>
        ))}
      </div>

      {shoppingItems.length === 0 ? (
        <p className="rounded-2xl bg-slate-50 px-4 py-7 text-center text-sm text-slate-500 dark:bg-[#081020]/70 dark:text-slate-400">
          List is empty. Updates live for you and {partnerFirstName || 'your partner'}.
        </p>
      ) : (
        <div className="space-y-4">
          {groupedUnchecked.map((group) => (
            <div key={group.category} className="space-y-1.5">
              <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
                {group.label}
              </p>
              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06] rounded-2xl bg-slate-50 dark:bg-[#081020]/75 px-3">
                {group.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 py-2">
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() =>
                        void toggleShoppingItemChecked(pairId, item.id, true, myFirstName)
                      }
                      className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left cursor-pointer disabled:opacity-50"
                    >
                      <Circle className="h-5 w-5 shrink-0 text-slate-400" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                          {item.name}
                          {item.quantity ? (
                            <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                              ({item.quantity})
                            </span>
                          ) : null}
                        </p>
                        <p className="text-[11px] text-slate-400">{item.addedByName}</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => void deleteShoppingItem(pairId, item.id)}
                      aria-label={`Remove ${item.name}`}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {checked.length > 0 && (
            <div className="border-t border-slate-200/70 pt-3 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400">
                  Ticked off ({checked.length})
                </span>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() =>
                    void clearCheckedShoppingItems(
                      pairId,
                      checked.map((i) => i.id)
                    )
                  }
                  className="text-xs font-semibold text-rose-600 hover:underline dark:text-rose-400 cursor-pointer disabled:opacity-40"
                >
                  Clear ticked
                </button>
              </div>
              <div className="space-y-1">
                {checked.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl px-2 py-1 opacity-75"
                  >
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => void toggleShoppingItemChecked(pairId, item.id, false, '')}
                      className="flex min-h-[40px] min-w-0 flex-1 items-center gap-3 text-left cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-teal-500" />
                      <span className="truncate text-sm text-slate-500 line-through dark:text-slate-400">
                        {item.name}
                        {item.checkedByName ? ` · ${item.checkedByName}` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => void deleteShoppingItem(pairId, item.id)}
                      aria-label={`Delete ${item.name}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:text-rose-500 cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
