import http from '@/axios/index.js';

export function emailList(accountId, allReceive, emailId, timeSort, size, type, full, searchParams = {}) {
    const {type: searchType, text, startDate, endDate} = searchParams
    return http.get('/email/list', {params: {accountId, allReceive, emailId, timeSort, size, type, full, searchType, text, startDate, endDate}})
}

export function emailDelete(emailIds) {
    return http.delete('/email/delete?emailIds=' + emailIds)
}

export function emailLatest(emailId, accountId, allReceive) {
    return http.get('/email/latest', {params: {emailId, accountId, allReceive, full: 0}, noMsg: true, timeout: 35 * 1000})
}

export function emailRead(emailIds) {
    return http.put('/email/read', {emailIds})
}

export function emailDetail(emailId) {
    return http.get('/email/detail', { params: { emailId } });
}

export function emailSend(form,progress) {
    return http.post('/email/send', form,{
        onUploadProgress: (e) => {
            progress(e)
        },
        noMsg: true
    })
}

export function emailMoveFolder(emailIds, folderId) {
    return http.put('/email/move-folder', {emailIds, folderId})
}

export function emailSetTags(emailIds, tagIds, mode) {
    return http.put('/email/set-tags', {emailIds, tagIds, mode})
}

export function emailListByFolder(folderId, emailId, size, {timeSort, ...search} = {}) {
    return http.get('/email/list-by-folder', {params: {folderId, emailId, size, full: 0, timeSort, text: search.text, searchType: search.type, startDate: search.startDate, endDate: search.endDate}})
}

export function emailListByTag(tagId, emailId, size, {timeSort, ...search} = {}) {
    return http.get('/email/list-by-tag', {params: {tagId, emailId, size, full: 0, timeSort, text: search.text, searchType: search.type, startDate: search.startDate, endDate: search.endDate}})
}
