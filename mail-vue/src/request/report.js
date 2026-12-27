import http from '@/axios/index.js'

export function getReportData(year, month, timeZone, scope = 'user', signal) {
    return http.get('/report/data', { params: { year, month, timeZone, scope }, signal });
}

export function refreshReport(year, month, timeZone, scope = 'user', signal) {
    return http.post('/report/refresh', { year, month, timeZone, scope }, { signal });
}
