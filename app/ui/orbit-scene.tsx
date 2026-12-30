'use client';
import React,{useEffect,useRef,useState} from 'react';
import {createMarketWalkScene} from './market-walk-scene';

export default function OrbitScene(){
  const host=useRef<HTMLDivElement>(null),[ready,setReady]=useState(false);
  useEffect(()=>{if(host.current)return createMarketWalkScene(host.current,()=>setReady(true))},[]);
  return <div className="orbit-visual market-walk-visual" role="group" aria-label="A landscaped white-stone garden walkway following a rising and falling market graph, with walking people and illustrative profit and loss moments">
    <div className="orbit-aura market-walk-aura"/><div ref={host} className="orbit-stage market-walk-stage"/>
    <div className={'market-walk-poster '+(ready?'scene-loaded':'')} aria-hidden="true"><img src="/market-walk/garden-path.webp" alt="" fetchPriority="high" /></div>
  </div>
}
