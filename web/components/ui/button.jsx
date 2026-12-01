import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
const buttonVariants = cva("ui-button", {
  variants: {
    variant: {default:"ui-primary",outline:"ui-outline",ghost:"ui-ghost",secondary:"ui-secondary",destructive:"ui-danger",link:"ui-link"},
    size: {default:"",sm:"ui-small",lg:"ui-large",icon:"ui-icon"}
  },
  defaultVariants:{variant:"default",size:"default"}
});
const Button = React.forwardRef(function Button({className,variant,size,asChild=false,...props},ref){
  const Component = asChild ? Slot : "button";
  return <Component ref={ref} className={buttonVariants({variant,size,className})} {...props}/>;
});
export { Button, buttonVariants };
export default Button;
