const { segment } = require('koishi')
const { resolve } = require('path')
const guildBind = require('../database/guildBind')
const qqOfficial = require('../util/qqOfficial')
const tmpIdPicker = require('../util/tmpIdPicker')
const truckyAppApi = require('../api/truckyAppApi')
const truckersMpApi = require('../api/truckersMpApi')
const evmOpenApi = require('../api/evmOpenApi')
const baiduTranslate = require('../util/baiduTranslate')
const { AtsIds } = require('../util/constant')
const common = require('../util/common')
const tileMapInfo = require('../util/tileMapInfo')
const imageSizeUtil = require('../util/imageSize')
const concurrency = require('../util/concurrency')
const netConfig = require('../util/netConfig');

// 各地图的瓦片 URL（插件据此推导 TileMapInfo.json 并实时计算坐标参数）
const TILE_URLS = {
  ets: 'https://ets_tiles.114512.xyz/20260903/tmp-ets-yellow/Tiles/{z}/{x}/{y}.png',
  promods: 'https://ets_tiles.114512.xyz/20260903/tmp-promods-yellow/Tiles/{z}/{x}/{y}.png',
  ats: 'https://ets_tiles.114512.xyz/20260903/tmp-ats-promods-yellow/Tiles/{z}/{x}/{y}.png',
}

/**
 * 定位
 */
module.exports = async (ctx, cfg, session, tmpId) => {
  if (ctx.puppeteer) {
    let atUser = null;
    if (tmpId && typeof tmpId === 'string' && tmpId.includes('<at ')) {
      const ats = tmpIdPicker.parseAt(tmpId);
      if (Array.isArray(ats) && ats.length > 0) atUser = ats[0];
      else if (ats && ats.failed) atUser = { id: null, name: '' };
      if (atUser && atUser.name) tmpIdPicker.cacheAtName(session.platform, atUser.id, atUser.name);
    }
    if (atUser) {
      const queryQQ = atUser.id;
      if (!queryQQ) {
        return `无法识别@的用户`;
      }
      const atBindings = await guildBind.listOf(ctx.database, session.platform, queryQQ);
      if (atBindings.length === 0) {
        return `该用户没有绑定玩家编号`;
      }
      // 多个绑定时挂起提问（是谁 @ 的不影响回复的人；被 @ 的人回复即可）；定位不支持 all
      const picked = await tmpIdPicker.pick(ctx, session, atBindings, {
        ownerKey: queryQQ,
        ownerName: atUser.name || '',
        allowAll: false
      });
      if (picked === null) {
        return; // 已列出序号等待用户回复
      }
      if (picked.length > 1) {
        // 并发查询（上限 2：每张定位图都要开 puppeteer page）
        const results = await concurrency.queryMany(picked, (id) => module.exports(ctx, cfg, session, id), {
          concurrency: concurrency.resolveConcurrency(cfg, 'image'),
          onError: (e, id) => ctx.logger.warn(`[定位] tmpId ${id} 失败: ${e.message}`),
        });
        return results.length === 1 ? results[0] : results;
      }
      tmpId = picked[0];
    }
    // 如果没有传入tmpId，尝试从绑定记录获取（多绑定时会列出序号供选择，支持多选=发多张定位图）
    if (!tmpId) {
      const bindings = await guildBind.listWithUnion(ctx.database, session.platform, session.userId, qqOfficial.buildIdentity(session))
      if (bindings.length === 0) {
        return `请输入正确的玩家编号`
      }
      const picked = await tmpIdPicker.pick(ctx, session, bindings, { allowAll: false })
      if (picked === null) {
        return // 已列出序号等待用户回复
      }
      if (picked.length > 1) {
        // 并发查询（上限 2：每张定位图都要开 puppeteer page）
        const results = await concurrency.queryMany(picked, (id) => module.exports(ctx, cfg, session, id), {
          concurrency: concurrency.resolveConcurrency(cfg, 'image'),
          onError: (e, id) => ctx.logger.warn(`[定位] tmpId ${id} 失败: ${e.message}`),
        })
        return results.length === 1 ? results[0] : results
      }
      tmpId = picked[0]
    }
    // 注意：定位刻意**不支持 all**（每个绑定都要各查一次玩家信息+线上位置，会放大请求量），
    // 两处 pick 都传 allowAll:false 关掉挂起期的 all。
    if (tmpId && isNaN(tmpId)) {
      return `请输入正确的玩家编号，或绑定玩家编号`
    }

    // 查询玩家信息
    let playerInfo = await truckersMpApi.player(ctx.http, tmpId)
    if (playerInfo.error) {
      return '玩家位置信息查询失败，请重试'
    }

    // 查询线上信息
    let playerMapInfo = await truckyAppApi.online(ctx.http, tmpId)
    if (playerMapInfo.error) {
      return '玩家线上信息查询失败，请重试'
    }
    if (!playerMapInfo.data.online) {
      return '玩家离线'
    }

    // 查询周边玩家，并处理数据（美卡需显式传 game=2，接口不传默认欧卡）
    const atsServerIdList = AtsIds
    const isAts = atsServerIdList.indexOf(playerMapInfo.data.server) !== -1
    let areaPlayersData = await evmOpenApi.mapPlayerList(ctx.http, playerMapInfo.data.server,
        playerMapInfo.data.x - 4000,
        playerMapInfo.data.y + 2500,
        playerMapInfo.data.x + 4000,
        playerMapInfo.data.y - 2500,
        isAts ? 2 : undefined)
    let areaPlayerList = []
    if (!areaPlayersData.error) {
      areaPlayerList = areaPlayersData.data
      let index = areaPlayerList.findIndex((player) => {
        return player.tmpId.toString() === tmpId.toString()
      })
      if (index !== -1) {
        areaPlayerList.splice(index, 1)
      }
    }
    areaPlayerList.push({
      axisX: playerMapInfo.data.x,
      axisY: playerMapInfo.data.y,
      tmpId
    })

    // promods服ID集合
    let promodsServerIdList = [50, 51]

    // 构建地图数据（在线的美卡服务器 → 用美卡地图）
    let data = {
      mapType: isAts ? 'ats' : (promodsServerIdList.indexOf(playerMapInfo.data.server) !== -1 ? 'promods' : 'ets'),
      avatar: playerInfo.data.smallAvatar,
      username: playerInfo.data.name,
      serverName: playerMapInfo.data.serverDetails.name,
      country: await baiduTranslate(ctx, cfg, playerMapInfo.data.location.poi.country),
      realName: await baiduTranslate(ctx, cfg, playerMapInfo.data.location.poi.realName),
      currentPlayerId: tmpId,
      centerX: playerMapInfo.data.x,
      centerY: playerMapInfo.data.y,
      playerList: areaPlayerList
    }

    let page
    try {
      // 从服务器实时拉取瓦片参数（TileMapInfo.json），避免每次更新地图都要改代码
      await tileMapInfo.attachTo(ctx, data, TILE_URLS)

      page = await ctx.puppeteer.page()
      await page.setViewport({ width: 1000, height: 1000, deviceScaleFactor: 2 })
      await page.goto(`file:///${resolve(__dirname, '../resource/position.html')}`, { waitUntil: 'domcontentloaded', timeout: netConfig.renderTimeout() })
      await page.evaluate(`setData(${JSON.stringify(data)})`)
      await common.sleep(100)
      await page.waitForNetworkIdle({ timeout: netConfig.renderTimeout() }).catch(() => { })
      const element = await page.$("#container")
        if (!element) throw new Error('未找到容器元素（模板可能未加载完成）');
      const box = await imageSizeUtil.measureElement(page)
      const img = segment.image(await element.screenshot({ encoding: "binary" }), "image/jpeg")
      if (box && img && img.attrs) {
        const size = imageSizeUtil.fitForTemplate('position.html', box.width, box.height)
        img.attrs.width = size.width
        img.attrs.height = size.height
      }
      return img
    } catch (e) {
      ctx.logger.error(`[渲染] command/tmpPosition.js 失败: ${e && e.message || e}`, e && e.stack ? e.stack : '');
      return '渲染异常，请重试'
    } finally {
      if (page) {
        await page.close()
      }
    }

  } else {
    return '未启用 puppeteer 服务'
  }
}