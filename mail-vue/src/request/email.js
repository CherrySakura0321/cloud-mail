import http from '@/axios/index.js';

export function emailMessage(emailId, admin = false, signal, noMsg = false) {
    return http.get(admin ? '/allEmail/message' : '/email/message', {params: {emailId}, signal, noMsg})
}

// 回收站翻页时同时传入上一页末条的 emailId 和 createTime。
export function emailList(params, searchParams = {}) {
    const {type: searchType, text, startDate, endDate} = searchParams
    return http.get('/email/list', {params: {...params, count: params.emailId ? 0 : undefined, searchType, text, startDate, endDate}})
}

// 普通列表的删除操作只将邮件移入回收站。
export function emailDelete(emailIds) {
    return http.delete('/email/delete?emailIds=' + emailIds)
}

// 从回收站删除，服务端按同步删除设置决定是否保留邮件记录。
export function trashDelete(emailIds) {
    return http.delete('/email/trashDelete?emailIds=' + emailIds)
}

// 将选中的回收站邮件恢复到各自的原邮箱。
export function emailRestore(emailIds) {
    return http.put('/email/restore', {emailIds})
}

export function emailLatest(emailId, accountId, allReceive) {
    return http.get('/email/latest', {params: {emailId, accountId, allReceive, full: 0}, noMsg: true, timeout: 35 * 1000})
}

export function emailMove(emailIds, folderId) {
    return http.put('/email/move', {emailIds, folderId})
}

export function emailRead(emailIds, unread) {
    return http.put('/email/read', {emailIds, unread})
}

export function emailDetail(emailId, folder) {
    return http.get('/email/detail', { params: { emailId, folder } });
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
    return http.get('/email/list-by-folder', {params: {folderId, emailId, size, full: 0, count: emailId ? 0 : undefined, timeSort, text: search.text, searchType: search.type, startDate: search.startDate, endDate: search.endDate}})
}

export function emailListByTag(tagId, emailId, size, {timeSort, ...search} = {}) {
    return http.get('/email/list-by-tag', {params: {tagId, emailId, size, full: 0, count: emailId ? 0 : undefined, timeSort, text: search.text, searchType: search.type, startDate: search.startDate, endDate: search.endDate}})
}
