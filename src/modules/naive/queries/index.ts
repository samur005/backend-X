import { GetNaiveInboundHandler } from './get-naive-inbound.handler';
import { GetNaiveUserLinkHandler } from './get-naive-user-link.query';

export const QUERIES = [GetNaiveInboundHandler, GetNaiveUserLinkHandler];

export { GetNaiveInboundQuery } from './get-naive-inbound.query';
export { GetNaiveUserLinkQuery } from './get-naive-user-link.query';
