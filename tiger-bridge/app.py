"""Private, read-only Tiger market-data bridge. No trading client or order endpoints."""
import collections
import datetime as dt
import hmac
import json
import math
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

_client = None
_lock = threading.RLock()
_calls = collections.defaultdict(collections.deque)


def serializable(value):
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, (dt.date, dt.datetime)):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(k): serializable(v) for k, v in value.items() if not str(k).startswith('_')}
    if isinstance(value, (list, tuple)):
        return [serializable(v) for v in value]
    if hasattr(value, 'to_dict'):
        try:
            return serializable(value.to_dict(orient='records'))
        except TypeError:
            return serializable(value.to_dict())
    if hasattr(value, 'item'):
        return serializable(value.item())
    if hasattr(value, '__dict__'):
        return serializable(vars(value))
    return str(value)


def client():
    global _client
    if _client is None:
        folder = os.environ.get('TIGER_CONFIG_DIR')
        if not folder:
            raise ValueError('Tiger credentials are not configured')
        from tigeropen.tiger_open_config import TigerOpenClientConfig
        from tigeropen.quote.quote_client import QuoteClient
        # Explicitly opt in to owning the device; never claim it on each request.
        _client = QuoteClient(TigerOpenClientConfig(props_path=folder),
                              is_grab_permission=os.getenv('TIGER_CLAIM_DEVICE') == 'true')
    return _client


class RateLimited(BlockingIOError):
    """Local per-function call budget exhausted; `retry_after` is the seconds until a slot frees up."""

    def __init__(self, retry_after):
        self.retry_after = max(retry_after, 0.0)
        super().__init__(f'Provider rate limit: retry after {max(int(self.retry_after + 0.999), 1)} seconds')


def invoke(name, *args, **kwargs):
    """One SDK call inside the local per-function budget; returns the SDK's own object."""
    with _lock:
        now = time.monotonic()
        q = _calls[name]
        while q and q[0] < now - 60:
            q.popleft()
        # Leave headroom for another consumer; one owner is recommended.
        # Tiger itself allows market_scanner 10 times a minute and answers nothing for a while once that is passed.
        limit = (8 if name in ('get_quote_permission', 'get_kline_quota', 'get_market_status')
                 else 9 if name == 'market_scanner' else 45)
        if len(q) >= limit:
            raise RateLimited(60 - (now - q[0]))
        q.append(now)
        return getattr(client(), name)(*args, **kwargs)


def call(name, *args, **kwargs):
    return serializable(invoke(name, *args, **kwargs))


def valid_symbol(s):
    return bool(s) and len(s) <= 16 and all(c in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-' for c in s)


def bounded(query, name, default, low, high):
    value = float(query.get(name, [default])[0])
    if not math.isfinite(value) or not low <= value <= high:
        raise ValueError('Invalid ' + name)
    return value


def scanner_page(query):
    """One page (200 names) of Tiger's US stock screener. A field's value comes back only when that field is used as
    a filter with real bounds, so the wide bounds below are there to fetch values, not to narrow the list; names that
    lack one of the fields are left out by Tiger. set=etf lists the ETFs (only funds carry a management fee).
    set=options carries each optionable stock's total open interest and put/call open-interest ratio; it is a list of
    its own so that a stock without options stays in the core list.
    Each page answers with a cursor; passing it back with the next page keeps one walk through the list consistent."""
    from tigeropen.common.consts import Market
    from tigeropen.common.consts.filter_fields import StockField as S, FinancialField
    from tigeropen.quote.domain.filter import StockFilter
    filters = [StockFilter(S.MarketValue, filter_min=bounded(query, 'minCap', 2e9, 1e8, 1e13)),
               StockFilter(S.Amount, filter_min=bounded(query, 'minAmount', 2e7, 1e5, 1e12))]
    kind = query.get('set', ['core'])[0]
    if kind == 'core':
        filters += [StockFilter(S.CurPrice, 0, 1e7), StockFilter(S.PreClosePrice, 0, 1e7),
                    StockFilter(S.OpenPrice, 0, 1e7), StockFilter(S.HighPrice, 0, 1e7),
                    StockFilter(S.LowPrice, 0, 1e7), StockFilter(S.Volume, 0, 1e13),
                    StockFilter(S.VolumeRatio, 0, 1e6), StockFilter(S.current_ChangeRate, -1, 100),
                    StockFilter(S.Amplitude, 0, 100), StockFilter(S.TurnoverRate, 0, 1000),
                    StockFilter(S.Week52High, 0, 1e7), StockFilter(S.Week52Low, 0, 1e7),
                    StockFilter(FinancialField.LargeInflowAmountToday, -1e13, 1e13)]
    elif kind == 'etf':
        filters.append(StockFilter(S.ManagementFee, 0, 100))
    elif kind == 'options':
        filters += [StockFilter(S.totalOI, 0, 1e12), StockFilter(S.putCallOiRatio, 0, 1e6)]
    else:
        raise ValueError('Unknown scanner set')
    cursor = query.get('cursor', [''])[0]
    if cursor and not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', cursor):
        raise ValueError('Invalid cursor')
    result = invoke('market_scanner', market=Market.US, filters=filters,
                    page=int(bounded(query, 'page', 0, 0, 500)), page_size=200, **({'cursor_id': cursor} if cursor else {}))
    if result is None:
        raise RateLimited(30)
    items = []
    for item in result.items or []:
        row = {'symbol': item.symbol}
        for field, value in (item.field_data or {}).items():
            name = getattr(field, 'name', str(field))
            if name not in ('StockCode', 'Market_Name'):
                row[name] = value
        items.append(row)
    return serializable({'page': result.page, 'totalPage': result.total_page, 'totalCount': result.total_count,
                         'cursor': getattr(result, 'cursor_id', None), 'items': items})


_expiry_cache = {}


def expiry_timestamp(symbol, expiry):
    from tigeropen.common.consts import Market
    entry = _expiry_cache.get(symbol)
    if not entry or time.monotonic() - entry[0] > 3600:
        rows = call('get_option_expirations', [symbol], market=Market.US)
        entry = (time.monotonic(), {r['date']: r['timestamp'] for r in rows if r.get('date') and r.get('timestamp')})
        _expiry_cache[symbol] = entry
    return entry[1].get(expiry, expiry)


def route(path, query):
    from tigeropen.common.consts import Market, BarPeriod, OptionAnalysisPeriod, CapitalPeriod, FinancialReportPeriodType
    from tigeropen.common.consts import Income, CashFlow, Balance, Valuation
    symbol = query.get('symbol', [''])[0].upper()
    symbols = [x.strip().upper() for x in query.get('symbols', [''])[0].split(',') if x.strip()]
    if path == '/options/analysis' and symbols and not symbol:
        symbol = symbols[0]
    if path not in ('/health', '/permissions', '/session', '/scanner', '/quotes/batch') and not valid_symbol(symbol):
        raise ValueError('Invalid symbol')
    today = dt.datetime.now(dt.timezone.utc).date()
    if path == '/health':
        return {'configured': bool(os.getenv('TIGER_CONFIG_DIR')), 'sdk': '3.8.0', 'readOnly': True}
    if path == '/permissions':
        return {'permissions': call('get_quote_permission'), 'quota': call('get_kline_quota')}
    if path == '/session':
        return call('get_market_status', Market.US)
    if path == '/quotes':
        return call('get_stock_briefs', [symbol])
    if path == '/quotes/batch':
        # Tiger refuses more than 50 symbols in one call.
        if not symbols or len(symbols) > 50 or not all(valid_symbol(s) for s in symbols):
            raise ValueError('Invalid symbols')
        return call('get_stock_briefs', symbols)
    if path == '/scanner':
        return scanner_page(query)
    if path == '/bars':
        return call('get_bars', [symbol], period=BarPeriod.DAY, limit=1200)
    if path == '/stock-volume/bars':
        from tigeropen.common.consts import QuoteRight, TradingSession
        periods = {'1min': BarPeriod.ONE_MINUTE, '15min': BarPeriod.FIFTEEN_MINUTES,
                   '30min': BarPeriod.HALF_HOUR, '60min': BarPeriod.ONE_HOUR,
                   '4hour': BarPeriod.FOUR_HOURS, 'day': BarPeriod.DAY}
        period = query.get('period', ['60min'])[0]
        if period not in periods:
            raise ValueError('Unsupported stock bar interval')
        begin = dt.date.fromisoformat(query.get('from', [''])[0])
        end = dt.date.fromisoformat(query.get('to', [''])[0])
        if begin > end or end > today or (today - begin).days > 370 or (end - begin).days > 31:
            raise ValueError('Invalid stock bar window')
        kwargs = {'period': periods[period], 'right': QuoteRight.NR,
                  'trade_session': TradingSession.Regular, 'limit': 1200}
        if period == '1min':
            if begin != end:
                raise ValueError('Minute history requires a single date')
            # SDK 3.8.0 date queries can retrieve older minute data without the
            # recent-month restriction of begin_time/end_time range queries.
            kwargs['date'] = begin.strftime('%Y%m%d')
        else:
            kwargs['begin_time'] = int(dt.datetime.combine(begin, dt.time(), dt.timezone.utc).timestamp() * 1000)
            kwargs['end_time'] = int(dt.datetime.combine(end + dt.timedelta(days=1), dt.time(), dt.timezone.utc).timestamp() * 1000) - 1
        return call('get_bars', [symbol], **kwargs)
    if path == '/options/expirations':
        return call('get_option_expirations', [symbol], market=Market.US)
    if path == '/options/chain':
        expiry = query.get('expiry', [''])[0]
        dt.date.fromisoformat(expiry)
        # A date string returns an empty chain for single-stock options; Tiger's own
        # expiry timestamp from get_option_expirations returns the real chain.
        # Without return_greek_value Tiger returns implied_vol and all Greeks as 0.
        return call('get_option_chain', symbol, expiry_timestamp(symbol, expiry), market=Market.US, return_greek_value=True)
    if path == '/options/depth':
        identifiers = query.get('contract', [])[:30]
        if not identifiers:
            raise ValueError('contract required')
        return call('get_option_depth', identifiers, market=Market.US)
    if path == '/options/analysis':
        periods = {'13week': OptionAnalysisPeriod.THIRTEEN_WEEK, '26week': OptionAnalysisPeriod.TWENTY_SIX_WEEK,
                   '52week': OptionAnalysisPeriod.FIFTY_TWO_WEEK, '3year': OptionAnalysisPeriod.THREE_YEAR}
        period = query.get('period', ['52week'])[0]
        if period not in periods:
            raise ValueError('Unsupported analysis period')
        batch = (symbols or [symbol])[:20]
        if not all(valid_symbol(s) for s in batch):
            raise ValueError('Invalid symbol')
        return call('get_option_analysis', batch, period=periods[period],
                    market=Market.US, require_volatility_list=True)
    if path == '/flow':
        return {'history': call('get_capital_flow', symbol, market=Market.US, period=CapitalPeriod.DAY, limit=260),
                'distribution': call('get_capital_distribution', symbol, market=Market.US)}
    if path == '/fundamentals':
        return call('get_stock_fundamental', [symbol], Market.US)
    if path == '/financials':
        return call('get_financial_report', [symbol], Market.US,
                    fields=[Income.total_revenue, Income.net_income, CashFlow.cash_from_ops,
                            CashFlow.levered_free_cash_flow, Balance.total_debt,
                            Balance.total_assets, Balance.total_liabilities],
                    period_type=FinancialReportPeriodType.QUARTERLY,
                    begin_date=str(today - dt.timedelta(days=365 * 3)), end_date=str(today))
    if path == '/valuation':
        return call('get_financial_daily', [symbol], Market.US,
                    fields=[Valuation.p_to_ltm_diluted_eps_before_extra, Valuation.market_cap_to_ltm_levered_fcf],
                    begin_date=str(today - dt.timedelta(days=365 * 3)), end_date=str(today))
    if path == '/events':
        # Preserve the response and coverage separately; absence is not confirmation.
        begin = dt.date.fromisoformat(query.get('from', [str(today)])[0])
        end = dt.date.fromisoformat(query.get('to', [str(today + dt.timedelta(days=100))])[0])
        if end < begin or (end - begin).days > 465:
            raise ValueError('Invalid event window')
        return {'earnings': call('get_corporate_earnings_calendar', Market.US, str(begin), str(end)),
                'complete': False, 'from': str(begin), 'to': str(end)}
    if path == '/dividends':
        return call('get_corporate_dividend', [symbol], Market.US, str(today), str(today + dt.timedelta(days=100)))
    raise ValueError('Unknown endpoint')


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        token = os.getenv('TIGER_BRIDGE_TOKEN', '')
        if not token or not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer ' + token):
            self.respond(401, {'error': 'Bridge authorization required'})
            return
        url = urlparse(self.path)
        try:
            data = route(url.path, parse_qs(url.query))
            self.respond(200, {'data': data, 'fetchedAt': dt.datetime.now(dt.timezone.utc).isoformat()})
        except BlockingIOError as exc:
            self.respond(429, {'error': str(exc), 'retryAfter': round(getattr(exc, 'retry_after', 60.0), 2)})
        except ValueError:
            self.respond(400, {'error': 'Invalid request or Tiger configuration missing'})
        except Exception as exc:
            if '4000' in str(exc) and 'permission denied' in str(exc):
                self.respond(403, {'error': 'Tiger permission denied (4000): option depth is not available to this account (Tiger sells no US option depth/Level 2 product)', 'type': type(exc).__name__})
                return
            # SDK error text can contain signed request details. Never return/log it.
            self.respond(502, {'error': 'Tiger request failed: check entitlement, device ownership and configuration', 'type': type(exc).__name__})

    def respond(self, code, body):
        payload = json.dumps(body, allow_nan=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        if code == 429:
            self.send_header('Retry-After', str(max(int(body.get('retryAfter', 60) + 0.999), 1)))
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_):
        pass


if __name__ == '__main__':
    ThreadingHTTPServer((os.getenv('TIGER_BRIDGE_HOST', '127.0.0.1'), 8788), Handler).serve_forever()
