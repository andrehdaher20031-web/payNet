const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const getItemsPayload = (responseData) => [
  responseData?.message?.data,
  responseData?.data?.message?.data,
  responseData?.data?.data,
  responseData?.data,
  responseData?.message,
  responseData,
].find((value) => isObject(value) && Array.isArray(value.items)) || null;

const withItemsPayload = (responseData, payload) => {
  if (getItemsPayload(responseData?.message?.data)) {
    return { ...responseData, message: { ...responseData.message, data: payload } };
  }
  if (getItemsPayload(responseData?.data?.message?.data)) {
    return {
      ...responseData,
      data: { ...responseData.data, message: { ...responseData.data.message, data: payload } },
    };
  }
  if (getItemsPayload(responseData?.data?.data)) {
    return { ...responseData, data: { ...responseData.data, data: payload } };
  }
  if (getItemsPayload(responseData?.data)) {
    return { ...responseData, data: payload };
  }
  if (getItemsPayload(responseData?.message)) {
    return { ...responseData, message: payload };
  }
  return { ...responseData, ...payload };
};

module.exports = { getItemsPayload, withItemsPayload };
