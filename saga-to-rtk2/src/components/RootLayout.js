import { Outlet } from "react-router-dom";
import React from 'react';

export function RootLayout() {
  return (
    <div>
      <div>Hello, World!</div>
      <Outlet /> {/* This renders child routes */}
    </div> 
  );
}
