// src/utils/positionSnapshot.js
// 计算当前总仓位比率 + 总资产并保存快照（仅收盘后保存，保证收盘价口径）
import { useFundStore } from '@/stores/funds'
import { useHoldingStore } from '@/stores/holdings'
import { usePriceStore } from '@/stores/prices'
import { savePositionSnapshot } from '@/api/supabase'
import { marketDate } from './historicalSnapshotLedger'

// 北京时间（UTC+8，无夏令时）工作日收盘后判断
function isAfterMarketClose() {
  const bj = new Date(Date.now() + 8 * 3600 * 1000)
  const dow = bj.getUTCDay()
  if (dow === 0 || dow === 6) return false
  return bj.getUTCHours() >= 15
}

// 某日外部资金净变动：只计 category=capital 且非"初始"的流水（买卖、调整不计）
export function sumCapitalChange(capitalLogs, date) {
  return capitalLogs
    .filter(l => l.category === 'capital' && l.note !== '初始' && marketDate(l.created_at || '') === date)
    .reduce((sum, l) => sum + (l.type === 'add' ? l.amount : -l.amount), 0)
}

// 收盘后补存当日快照（已有则覆盖为收盘价口径）
export async function ensurePeriodicSnapshot() {
  if (!isAfterMarketClose()) return
  const fundStore = useFundStore()
  const holdingStore = useHoldingStore()
  const priceStore = usePriceStore()
  await Promise.all([
    fundStore.loadCapitalLogs(),
    holdingStore.loadHoldings()
  ])
  const codes = holdingStore.stockCodes
  if (codes.length) await priceStore.loadPrices(codes)
  await saveCurrentPositionSnapshot()
}

export async function saveCurrentPositionSnapshot() {
  if (!isAfterMarketClose()) return
  const fundStore = useFundStore()
  const holdingStore = useHoldingStore()
  const priceStore = usePriceStore()

  const totalAvailable = fundStore.totalAvailable
  const holdings = holdingStore.holdings
  const prices = priceStore.prices
  if (fundStore.error || holdingStore.error || holdings.some(h => !(prices[h.stock_code]?.price > 0))) return

  const totalMv = holdings.reduce((s, h) => {
    return s + (prices[h.stock_code]?.price || 0) * h.quantity
  }, 0)
  const asset = totalMv + totalAvailable
  const ratio = asset > 0 ? (totalMv / asset) * 100 : 0

  // 计算本日外部资金净变动（排除"初始"，只计增减资）
  const today = marketDate()
  const todayCapitalChanges = sumCapitalChange(fundStore.capitalLogs, today)

  await savePositionSnapshot(today, {
    ratio: parseFloat(ratio.toFixed(1)),
    asset: Math.round(asset),
    capitalChange: todayCapitalChanges,
    updatedAt: new Date().toISOString()
  })
}
