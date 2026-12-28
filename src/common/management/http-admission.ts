import type {Request,Response,NextFunction} from 'express';
import {enterManagedHttp} from './local-admission';
/** Counts response lifetime, including abort; not detached async work. */
export function managementHttpAdmission(_req:Request,res:Response,next:NextFunction):void{
    let release:()=>void;
    try{release=enterManagedHttp();}
    catch{res.status(503).json({message:'Maintenance admission unavailable'});return;}
    res.once('finish',release);res.once('close',release);
    try{next();}catch(e){release();throw e;}
}
