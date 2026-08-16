import {
  SCRIPT_ENDPOINTS,
  SCRIPT_SOURCE,
  buildCreateBody,
} from './baidu-yijing-protocol.mjs';
import {
  calculateScriptPrice,
  fetchVoiceLists,
  listGeneratedScripts,
  postJson,
  postWithoutJsonBody,
  synthesizeTts,
} from './baidu-yijing.mjs';

function objectValue(value) {
  return value && typeof value === 'object' ? value : {};
}

function asOptions(value) {
  return value && typeof value === 'object' ? value : {};
}

function withInjectedPostJson(options, source) {
  return {
    ...asOptions(options),
    ...(typeof source.postJson === 'function' ? { postJson: source.postJson } : {}),
  };
}

/** Thin protocol wrappers; business confirmation and state transitions remain
 * in the batch stage and legacy CLI implementations. */
export function createBaiduAdapter(overrides = {}) {
  const source = objectValue(overrides);

  const listSource4 = async (options = {}) => {
    if (typeof source.listSource4 === 'function') return source.listSource4(options);
    if (typeof source.listGeneratedScripts === 'function') return source.listGeneratedScripts(4, options);
    return listGeneratedScripts(4, withInjectedPostJson(options, source));
  };

  const calculatePrice = async (wordCountOrOptions, taskCount = 1, options = {}) => {
    if (typeof source.calculatePrice === 'function') return source.calculatePrice(wordCountOrOptions, taskCount, options);
    if (typeof source.calculateScriptPrice === 'function') return source.calculateScriptPrice(wordCountOrOptions, taskCount, options);
    return calculateScriptPrice(wordCountOrOptions, taskCount, withInjectedPostJson(options, source));
  };

  const createBatch = async (input = {}, maybeCost, maybeOptions = {}) => {
    if (typeof source.createBatch === 'function') return source.createBatch(input, maybeCost, maybeOptions);
    if (input?.endpoint && input?.body) {
      const post = typeof source.postJson === 'function' ? source.postJson : postJson;
      return post(input.endpoint, input.body, {}, asOptions(input.options));
    }
    const request = input && typeof input === 'object' && Array.isArray(input.tasks)
      ? input
      : { tasks: Array.isArray(input) ? input : [], cost: maybeCost, ...(asOptions(maybeOptions)) };
    const body = request.body || buildCreateBody({
      source: request.source ?? SCRIPT_SOURCE.EXCEL_SEPARATE_ENTRANCE,
      tasks: request.tasks,
      cost: request.cost,
    });
    const requestOptions = request.options || request.dependencies || {};
    const post = typeof source.postJson === 'function' ? source.postJson : postJson;
    return post(SCRIPT_ENDPOINTS.create, body, {}, requestOptions);
  };

  const pollBatch = async (options = {}) => {
    if (typeof source.pollBatch === 'function') return source.pollBatch(options);
    if (typeof options.list === 'function') return options.list(options);
    return listSource4(options.requestOptions || options);
  };

  const synthesize = async (options = {}, dependencies = {}) => {
    if (typeof source.synthesizeTts === 'function') return source.synthesizeTts(options, dependencies);
    return synthesizeTts(options, {
      ...source.ttsDependencies,
      ...dependencies,
      ...withInjectedPostJson({}, source),
    });
  };

  // These helpers are intentionally not part of the required adapter surface;
  // stages use them only for the existing read-only voice/ST S seams.
  const getVoices = async (options = {}) => {
    if (typeof source.fetchVoiceLists === 'function') return source.fetchVoiceLists(options);
    return fetchVoiceLists(withInjectedPostJson(options, source));
  };
  const post = async (endpoint, body, options = {}) => {
    if (typeof source.postJson === 'function') return source.postJson(endpoint, body, {}, options);
    return postJson(endpoint, body, {}, options);
  };
  const postRaw = async (endpoint, body, options = {}) => {
    if (typeof source.postWithoutJsonBody === 'function') return source.postWithoutJsonBody(endpoint, body, {}, options);
    return postWithoutJsonBody(endpoint, body, {}, options);
  };

  const adapter = {
    listSource4,
    calculatePrice,
    createBatch,
    pollBatch,
    synthesizeTts: synthesize,
  };
  // Keep the required public surface exact; the three transport helpers are
  // non-enumerable compatibility seams used only by batch-pipeline.
  Object.defineProperties(adapter, {
    fetchVoiceLists: { value: getVoices },
    postJson: { value: post },
    postWithoutJsonBody: { value: postRaw },
  });
  return Object.freeze(adapter);
}
