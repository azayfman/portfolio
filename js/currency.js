// Rates are USD per unit, from the user's fill or statement. Conversions are
// historical and stay fixed even if the exchange rate later changes.
export const currencies = 'USD AED ARS AUD BRL CAD CHF CLP CNY COP CZK DKK EGP EUR GBP HKD HUF IDR ILS INR ISK JPY KRW KWD MXN MYR NOK NZD PEN PHP PKR PLN QAR RON SAR SEK SGD THB TRY TWD UAH VND ZAR'.split(' ');

function valid(fx) {
  return fx && currencies.includes(fx.code) && fx.code !== 'USD' &&
    Number.isFinite(fx.rate) && fx.rate>0 && Number.isFinite(fx.value) && fx.value >= 0 &&
    Number.isFinite(fx.fee) && fx.fee >= 0 &&
    Number.isFinite(fx.rate * (fx.value + fx.fee));
}
export function exchange(trade, code, rate) {
  if (code === 'USD') return trade;
  const dividend = trade.k === 'dividend';
  const fx = {code,rate,value:dividend ? trade.n : trade.p,fee:trade.fee || 0};
  if (!valid(fx) || trade.open || !Number.isFinite(trade.d) || trade.net != null ||
      !Number.isFinite(fx.value * rate * (dividend ? 1 : trade.n) + fx.fee * rate)) return null;
  const result = {...trade,fx};
  if (dividend) result.n = fx.value * rate;
  else result.p = fx.value * rate;
  if (fx.fee) result.fee = fx.fee * rate;
  return result;
}

export function validFX(t) {
  const {fx} = t;
  if (fx === undefined) return true;
  if (!valid(fx) || t.open || t.net != null || (t.k === 'dividend' && fx.fee)) return false;
  return fx.value * fx.rate === (t.k === 'dividend' ? t.n : t.p) && fx.fee * fx.rate === (t.fee || 0);
}

export function originalFill(t) {
  if (!t?.fx) return t;
  const {value,fee} = t.fx;
  return t.k === 'dividend' ? {...t,n:value} : {...t,p:value,fee:fee || undefined};
}
