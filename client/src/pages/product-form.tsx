import { confirmAction } from "@/lib/confirm-action";
import { t, enumLabel } from "@/lib/language";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  ArrowLeft,
  Loader2,
  RefreshCw,
  Copy,
  Info,
  Sparkles,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Badge } from "@/components/ui/badge";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useActionAccess } from "@/lib/action-permissions";
import { ImageUploader } from "@/components/image-uploader";
import type { Product } from "@shared/schema";
import { buildUnitSummary, generateSuggestedMethods, getDerivedUnitConfig, getMethodFactor } from "@shared/unit-config";

const positiveMoneyString = (label: string) =>
  z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/, `${label} must have up to 8 digits and 2 decimal places`);

const positiveQuantityString = (label: string, allowEmpty = true) =>
  z.string().optional().refine((value) => {
    if (!value?.trim()) return allowEmpty;
    const amount = Number(value);
    return /^\d{1,8}(?:\.\d{1,2})?$/.test(value) && amount > 0;
  }, `${label} must be greater than 0 with up to 8 digits and 2 decimal places`);

const pricingMethodSchema = z.object({
  methodName: z.string().min(1, t("Method name is required")),
  factor: z.string().optional().default("1"),
  retailPrice: positiveMoneyString("Retail price"),
  wholesalePrice: positiveMoneyString("Wholesale price"),
  isDefault: z.boolean().optional(),
});

const productFormSchema = z.object({
  name: z.string().trim().min(1, t("Product name is required")).max(250),
  sku: z.string().trim().min(1, "SKU is required").max(100),
  barcode: z.string().trim().max(64).optional(),
  category: z.enum(["electrical", "cables", "lighting", "plumbing", "sanitary", "tools", "cement", "steel", "construction", "paint", "adhesives", "other"]),
  variety: z.string().optional(),
  description: z.string().optional(),
  origin: z.string().optional(),
  retailPrice: positiveMoneyString("Retail price"),
  wholesalePrice: positiveMoneyString("Wholesale price"),
  costPrice: positiveMoneyString("Cost price"),
  unit: z.string().min(1, t("Base stock unit is required")),
  subUnitName: z.string().optional(),
  subUnitsPerUnit: positiveQuantityString("Sub units per base unit"),
  weightUnit: z.string().optional(),
  weightPerUnit: positiveQuantityString("Weight per base unit"),
  weightPerSubUnit: positiveQuantityString("Weight per sub unit"),
  lowStockThreshold: z.string().min(1, t("Low stock threshold is required")).refine((value) => Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 2147483647, t("Low stock threshold must be 0 or higher")),
  imageUrl: z.string().optional(),
  publicVisible:z.boolean().default(true),
  pricingMethods: z.array(pricingMethodSchema).min(1, t("At least one pricing method is required")),
}).superRefine((data, ctx) => {
  const hasSubUnitName = !!data.subUnitName?.trim();
  const hasSubUnitsPerUnit = !!data.subUnitsPerUnit?.trim();
  if (hasSubUnitName !== hasSubUnitsPerUnit) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: hasSubUnitName ? ["subUnitsPerUnit"] : ["subUnitName"],
      message: t("Complete both sub unit name and quantity, or leave both empty."),
    });
  }

  if (data.weightUnit?.trim() && !data.weightPerUnit?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["weightPerUnit"],
      message: t("Enter the weight per base unit when a weight unit is selected."),
    });
  }

  const methodNames = new Set<string>();
  data.pricingMethods.forEach((method, index) => {
    const normalized = method.methodName.trim().toLowerCase();
    if (methodNames.has(normalized)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pricingMethods", index, "methodName"],
        message: t("This pricing method is already added."),
      });
    }
    methodNames.add(normalized);
  });
});

type ProductFormData = z.infer<typeof productFormSchema>;

// Helper function to generate professional SKU
function generateSKU(
  productName: string,
  category: string,
  variety?: string,
  origin?: string
): string {
  const cleanName = productName
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .substring(0, 6);

  const categoryMap: Record<string, string> = {
    other: "OTH",
  };
  const categoryCode = categoryMap[category] || "PRO";

  const varietyCode = variety
    ? variety.toUpperCase().replace(/[^A-Z0-9]/g, "").substring(0, 3)
    : "GEN";

  const originCode = origin
    ? origin.toUpperCase().split(/[, ]/)[0].substring(0, 2)
    : "XX";

  const timestamp = Date.now();
  const sequence = (timestamp % 10000).toString().padStart(4, "0");

  return `${categoryCode}-${cleanName.padEnd(6, "X")}-${varietyCode}-${originCode}-${sequence}`;
}

function generateSimpleSKU(productName: string, category: string): string {
  const categoryMap: Record<string, string> = {
    other: "OTH",
  };

  const categoryCode = categoryMap[category] || "PRO";

  const nameCode = productName
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .substring(0, 3)
    .padEnd(3, "X");

  const timestamp = Date.now();
  const sequence = (timestamp % 1000).toString().padStart(3, "0");

  return `${categoryCode}-${nameCode}-${sequence}`;
}

export default function ProductFormPage() {
  const [, setLocation] = useLocation();
  const params = useParams<{ id?: string }>();
  const isEditing = !!params.id && params.id !== "new";
  const { toast } = useToast();
  const canEditProducts = useActionAccess("products.edit").canAccess;
  const [imageUploading, setImageUploading] = useState(false);
  const [skuFormat, setSkuFormat] = useState<"detailed" | "simple">("simple");

  const { data: product, isLoading: isLoadingProduct } = useQuery<Product>({
    queryKey: ["/api/products", params.id],
    enabled: !!isEditing,
  });

  const { data: productPricingMethods, isLoading: isLoadingMethods, isError: methodsError } = useQuery<any[]>({
    queryKey: ["/api/products", params.id, "sales-methods"],
    enabled: !!isEditing,
    queryFn: async () => {
      const res = await fetch(`/api/products/${params.id}/sales-methods`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error(t("Failed to fetch pricing methods"));
      return res.json();
    },
  });

  const form = useForm<z.input<typeof productFormSchema>, unknown, ProductFormData>({
    resolver: zodResolver(productFormSchema),
    defaultValues: {
      name: "",
      sku: "",
      barcode: "",
      category: "other",
      variety: "",
      description: "",
      origin: "",
      retailPrice: "",
      wholesalePrice: "",
      costPrice: "",
      unit: "piece",
      subUnitName: "",
      subUnitsPerUnit: "",
      weightUnit: "",
      weightPerUnit: "",
      weightPerSubUnit: "",
      lowStockThreshold: "10",
      imageUrl: "",
      publicVisible:true,
      pricingMethods: [
        {
          methodName: "piece",
          factor: "1",
          retailPrice: "",
          wholesalePrice: "",
          isDefault: true,
        },
      ],
    },
  });

  const {
    fields: pricingFields,
    append: appendPricingMethod,
    remove: removePricingMethod,
  } = useFieldArray({
    control: form.control,
    name: "pricingMethods",
  });

  const productName = form.watch("name");
  const category = form.watch("category");
  const variety = form.watch("variety");
  const origin = form.watch("origin");
  const selectedUnit = form.watch("unit");
  const subUnitName = form.watch("subUnitName");
  const subUnitsPerUnit = form.watch("subUnitsPerUnit");
  const weightUnit = form.watch("weightUnit");
  const weightPerUnit = form.watch("weightPerUnit");
  const weightPerSubUnit = form.watch("weightPerSubUnit");
  const watchedPricingMethods = form.watch("pricingMethods");

  const retailPrice = form.watch("retailPrice");
  const wholesalePrice = form.watch("wholesalePrice");

  const methodOptions = useMemo(() => {
    const suggestions = generateSuggestedMethods(
      {
        unit: selectedUnit,
        subUnitName,
        subUnitsPerUnit,
        weightUnit,
        weightPerUnit,
        weightPerSubUnit,
      },
      retailPrice,
      wholesalePrice,
    );

    return suggestions.map((item) => ({
      label: item.methodName,
      value: item.methodName,
      factor: item.factor,
      retailPrice: item.retailPrice,
      wholesalePrice: item.wholesalePrice,
      isDefault: item.isDefault,
    }));
  }, [
    selectedUnit,
    subUnitName,
    subUnitsPerUnit,
    weightUnit,
    weightPerUnit,
    weightPerSubUnit,
    retailPrice,
    wholesalePrice,
  ]);

  const selectedMethodNames =
    watchedPricingMethods?.map((item) => item?.methodName).filter(Boolean) || [];

  const handleMethodSelection = (index: number, methodName: string) => {
    const selected = methodOptions.find((item) => item.value === methodName);
    if (!selected) return;

    form.setValue(`pricingMethods.${index}.methodName`, selected.value, {
      shouldDirty: true,
      shouldValidate: true,
    });

    form.setValue(`pricingMethods.${index}.factor`, selected.factor, {
      shouldDirty: true,
      shouldValidate: true,
    });

    const currentRetail = form.getValues(`pricingMethods.${index}.retailPrice`);
    const currentWholesale = form.getValues(`pricingMethods.${index}.wholesalePrice`);

    if (!currentRetail || isBaseMethod(selected.value)) {
      form.setValue(`pricingMethods.${index}.retailPrice`, selected.retailPrice || "", {
        shouldDirty: true,
        shouldValidate: true,
      });
    }

    if (!currentWholesale || isBaseMethod(selected.value)) {
      form.setValue(`pricingMethods.${index}.wholesalePrice`, selected.wholesalePrice || "", {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
  };

  const derivedUnitConfig = useMemo(
    () => getDerivedUnitConfig({
      unit: selectedUnit,
      subUnitName,
      subUnitsPerUnit,
      weightUnit,
      weightPerUnit,
      weightPerSubUnit,
    }),
    [selectedUnit, subUnitName, subUnitsPerUnit, weightUnit, weightPerUnit, weightPerSubUnit],
  );

  const unitSummary = useMemo(
    () => buildUnitSummary({
      unit: selectedUnit,
      subUnitName,
      subUnitsPerUnit,
      weightUnit,
      weightPerUnit,
      weightPerSubUnit,
    }),
    [selectedUnit, subUnitName, subUnitsPerUnit, weightUnit, weightPerUnit, weightPerSubUnit],
  );

  useEffect(() => {
    if (!isEditing && productName && category && !form.getFieldState('sku').isDirty) {
      const generatedSKU =
        skuFormat === "detailed"
          ? generateSKU(productName, category, variety, origin)
          : generateSimpleSKU(productName, category);
      form.setValue("sku", generatedSKU);
    }
  }, [productName, category, variety, origin, skuFormat, form, isEditing]);

  // Only user edits synchronize prices. Loading an existing product must
  // preserve any historical overrides until the user explicitly edits a price.
  const isBaseMethod = (name?: string) =>
    !!selectedUnit && name?.trim().toLowerCase() === selectedUnit.trim().toLowerCase();

  const syncBasePrice = (key: "retailPrice" | "wholesalePrice", value: string) => {
    form.getValues("pricingMethods").forEach((method, index) => {
      if (isBaseMethod(method.methodName)) {
        form.setValue(`pricingMethods.${index}.${key}`, value, { shouldDirty: true, shouldValidate: true });
      }
    });
  };

  useEffect(() => {
    if (isEditing) return;
    const methods = form.getValues("pricingMethods");
    if (methods.length === 1 && methods[0].isDefault && methods[0].methodName !== selectedUnit) {
      form.setValue("pricingMethods.0", {
        ...methods[0], methodName: selectedUnit || "piece", factor: "1",
        retailPrice: form.getValues("retailPrice"), wholesalePrice: form.getValues("wholesalePrice"),
      });
    }
  }, [selectedUnit, form, isEditing]);

  useEffect(() => {
    if (product && productPricingMethods && !form.formState.isDirty) {
      form.reset({
        name: product.name,
        sku: product.sku,
        barcode: product.barcode || "",
        category: product.category === "fruit" || product.category === "vegetable" ? "other" : product.category,
        variety: product.variety || "",
        description: product.description || "",
        origin: product.origin || "",
        retailPrice: product.retailPrice,
        wholesalePrice: product.wholesalePrice,
        costPrice: product.costPrice,
        unit: product.unit,
        subUnitName: product.subUnitName || "",
        subUnitsPerUnit: product.subUnitsPerUnit || "",
        weightUnit: product.weightUnit || "",
        weightPerUnit: product.weightPerUnit || "",
        weightPerSubUnit: product.weightPerSubUnit || "",
        lowStockThreshold: String(product.lowStockThreshold),
        imageUrl: product.imageUrl || "",
        publicVisible:(product as Product & {publicVisible?:boolean}).publicVisible!==false,
        pricingMethods:
          productPricingMethods.length > 0
            ? productPricingMethods.map((method: any) => ({
                methodName: method.methodName,
                factor: method.factor,
                retailPrice: method.retailPrice,
                wholesalePrice: method.wholesalePrice,
                isDefault: method.isDefault,
              }))
            : [
                {
                  methodName: product.unit || "piece",
                  factor: getMethodFactor({ unit: product.unit, subUnitName: product.subUnitName || "", subUnitsPerUnit: product.subUnitsPerUnit || "", weightUnit: product.weightUnit || "", weightPerUnit: product.weightPerUnit || "", weightPerSubUnit: product.weightPerSubUnit || "" }, product.unit)?.toString() || "1",
                  retailPrice: product.retailPrice,
                  wholesalePrice: product.wholesalePrice,
                  isDefault: true,
                },
              ],
      });
    }
  }, [product, productPricingMethods, form]);

  const handleRegenerateSKU = () => {
    if (productName && category) {
      const generatedSKU =
        skuFormat === "detailed"
          ? generateSKU(productName, category, variety, origin)
          : generateSimpleSKU(productName, category);
      form.setValue("sku", generatedSKU);
      toast({
        title: t("SKU regenerated"),
        description: t("New SKU has been generated"),
      });
    } else {
      toast({
        variant: "destructive",
        title: t("Cannot generate SKU"),
        description: t("Please enter product name and category first"),
      });
    }
  };

  const handleCopySKU = () => {
    const sku = form.getValues("sku");
    if (sku) {
      navigator.clipboard.writeText(sku);
      toast({
        title: t("Copied to clipboard"),
        description: t("SKU copied"),
      });
    }
  };

  const handleChangeSKUFormat = (format: "simple" | "detailed") => {
    setSkuFormat(format);
    if (!isEditing && productName && category) {
      const generatedSKU =
        format === "detailed"
          ? generateSKU(productName, category, variety, origin)
          : generateSimpleSKU(productName, category);
      form.setValue("sku", generatedSKU);
    }
  };

  const syncPricingMethodFactors = (methods: z.input<typeof productFormSchema>["pricingMethods"]) => {
    return methods.map((method, index) => {
      const resolvedFactor = getMethodFactor(
        {
          unit: selectedUnit,
          subUnitName,
          subUnitsPerUnit,
          weightUnit,
          weightPerUnit,
          weightPerSubUnit,
        },
        method.methodName,
      );

      return {
        ...method,
        factor: (resolvedFactor ?? Number(method.factor || 1)).toString(),
        isDefault: !!method.isDefault,
      };
    });
  };

  useEffect(() => {
    const currentMethods = form.getValues("pricingMethods") || [];
    if (!currentMethods.length) return;

    const nextMethods = syncPricingMethodFactors(currentMethods);
    const changed = JSON.stringify(currentMethods.map((m) => [m.methodName, m.factor])) !== JSON.stringify(nextMethods.map((m) => [m.methodName, m.factor]));
    if (changed) {
      form.setValue("pricingMethods", nextMethods, { shouldDirty: false });
    }
  }, [selectedUnit, subUnitName, subUnitsPerUnit, weightUnit, weightPerUnit, weightPerSubUnit, JSON.stringify((watchedPricingMethods || []).map((method) => method?.methodName))]);

  const generatePricingMethodsFromStructure = () => {
    const suggestedMethods = generateSuggestedMethods(
      {
        unit: selectedUnit,
        subUnitName,
        subUnitsPerUnit,
        weightUnit,
        weightPerUnit,
        weightPerSubUnit,
      },
      retailPrice,
      wholesalePrice,
    );

    if (suggestedMethods.length === 0) {
      toast({
        variant: "destructive",
        title: t("Unable to generate methods"),
        description: t("Complete the stock structure first."),
      });
      return;
    }

    form.setValue("pricingMethods", syncPricingMethodFactors(suggestedMethods), {
      shouldDirty: true,
      shouldValidate: true,
    });

    if (derivedUnitConfig.subUnitsPerUnit > 0 && derivedUnitConfig.weightPerUnit > 0) {
      form.setValue(
        "weightPerSubUnit",
        derivedUnitConfig.weightPerSubUnit.toFixed(2).replace(/\.?0+$/, ""),
        { shouldDirty: true },
      );
    }

    toast({
      title: t("Pricing methods generated"),
      description: t("Methods now match your package and unit conversions."),
    });
  };

  const normalizeProductPayload = (data: ProductFormData) => ({
    ...data,
    imageUrl: data.imageUrl?.trim() || null,
    subUnitName: data.subUnitName?.trim() || null,
    subUnitsPerUnit: data.subUnitsPerUnit?.trim() || null,
    weightUnit: data.weightUnit?.trim() || null,
    weightPerUnit: data.weightPerUnit?.trim() || null,
    weightPerSubUnit:
      data.weightPerSubUnit?.trim() ||
      (derivedUnitConfig.weightPerSubUnit > 0
        ? derivedUnitConfig.weightPerSubUnit.toFixed(2).replace(/\.?0+$/, "")
        : null),
  });

  const createMutation = useMutation({
    mutationFn: async (data: ProductFormData) => {
      if (!data.sku && data.name && data.category) {
        data.sku =
          skuFormat === "detailed"
            ? generateSKU(data.name, data.category, data.variety, data.origin)
            : generateSimpleSKU(data.name, data.category);
      }

      const normalizedData = normalizeProductPayload(data);
      const { pricingMethods, ...productData } = normalizedData;

      const res = await apiRequest("POST", "/api/products", {
        ...productData,
        lowStockThreshold: Number(data.lowStockThreshold),
        pricingMethods: syncPricingMethodFactors(pricingMethods),
      });

      const createdProduct = await res.json();


      return createdProduct;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/products"] });
      toast({
        title: t("Product created successfully"),
        description: `Product with SKU ${data.sku} has been added`,
      });
      setLocation("/products");
    },
    onError: (error: any) => {
      if (error.code === "DUPLICATE_BARCODE") form.setError("barcode", { message: error.message }, { shouldFocus: true });
      else if (error.message.includes("SKU already exists")) {
        form.setError("sku", {
          message: t("SKU already exists in this branch. Check archived products or choose a different SKU."),
        }, { shouldFocus: true });
      } else {
        toast({
          variant: "destructive",
          title: t("Failed to create product"),
          description: error.message,
        });
      }
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (data: ProductFormData) => {
      const normalizedData = normalizeProductPayload(data);
      const { pricingMethods, ...productData } = normalizedData;

      const save = (confirmUnitChange?: boolean) => apiRequest("PATCH", `/api/products/${params.id}`, {
        ...productData,
        lowStockThreshold: Number(data.lowStockThreshold),
        pricingMethods: syncPricingMethodFactors(pricingMethods),
        confirmUnitChange,
      });
      const res = await save().catch(async (error: Error & { code?: string }) => {
        if (error.code !== "UNIT_CHANGE" || !await confirmAction(t("Changer l’unité de stock ?"), error.message, t("Changer l’unité"))) throw error;
        return save(true);
      });

      const updatedProduct = await res.json();


      return updatedProduct;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/products"] });
      toast({ title: t("Product updated successfully") });
      setLocation("/products");
    },
    onError: (error: any) => {
      if (error.code === "DUPLICATE_BARCODE") return form.setError("barcode", { message: error.message }, { shouldFocus: true });
      toast({
        variant: "destructive",
        title: t("Failed to update product"),
        description: error.message,
      });
    },
  });

  const onSubmit = (data: ProductFormData) => {
    if (imageUploading) return;
    if (!data.sku && data.name && data.category) {
      data.sku =
        skuFormat === "detailed"
          ? generateSKU(data.name, data.category, data.variety, data.origin)
          : generateSimpleSKU(data.name, data.category);
    }

    const methods = data.pricingMethods || [];
    const firstDefaultIndex = methods.findIndex((m) => !!m.isDefault);
    if (firstDefaultIndex === -1 && methods.length > 0) {
      methods[0].isDefault = true;
    } else if (firstDefaultIndex >= 0) {
      methods.forEach((method, index) => {
        method.isDefault = index === firstDefaultIndex;
      });
    }

    const defaultCount = methods.filter((m) => !!m.isDefault).length;

    if (defaultCount > 1) {
      toast({
        variant: "destructive",
        title: t("Invalid pricing methods"),
        description: t("Only one pricing method can be default"),
      });
      return;
    }

    if (isEditing) {
      updateMutation.mutate(data);
    } else {
      createMutation.mutate(data);
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  if (isEditing && (isLoadingProduct || isLoadingMethods)) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isEditing && (!product || methodsError)) return <div role="alert">{t("Unable to load product or pricing methods. Please refresh before editing.")}</div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button aria-label={t("Back")}
          variant="ghost"
          size="icon"
          onClick={() => setLocation("/products")}
          data-testid="button-back"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {isEditing ? t("Modifier le produit") : t("Ajouter un produit")}
          </h1>
          <p className="text-muted-foreground">
            {isEditing ? t("Modifiez les informations de cet article.") : t("Saisissez le nom, l’unité de stock et les prix.")}
          </p>
        </div>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit, (errors) => toast({ variant: "destructive", title: t("Vérifiez les champs du produit"), description: Object.keys(errors).join(", ") }))} className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex flex-wrap items-center gap-2">{t("Informations générales")}{!isEditing && (
                    <Badge variant="outline" className="flex items-center gap-1">
                      <Sparkles className="h-3 w-3" />
                      {t("Auto SKU")}
                    </Badge>
                  )}
                </CardTitle>
              </CardHeader>

              <CardContent className="space-y-4">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Nom du produit *")}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t("Ex. : câble électrique 2,5 mm²")}
                          data-testid="input-product-name"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <FormLabel className="text-sm font-medium">{t("Référence du produit")}</FormLabel>
                    {!isEditing && (
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-1">
                            <span className="text-sm font-medium text-green-600">{t("Généré automatiquement")}</span>
                          </div>
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Info className="h-4 w-4 text-muted-foreground cursor-help" />
                              </TooltipTrigger>
                              <TooltipContent>
                                <p className="text-sm">
                                  {t("SKU is automatically generated based on product details")}
                                </p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        </div>
                      </div>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={skuFormat === "simple" ? "default" : "outline"}
                        onClick={() => handleChangeSKUFormat("simple")}
                        className="text-xs"
                      >
                        {t("Simple Format")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={skuFormat === "detailed" ? "default" : "outline"}
                        onClick={() => handleChangeSKUFormat("detailed")}
                        className="text-xs"
                      >
                        {t("Detailed Format")}
                      </Button>
                    </div>
                  )}

                  <FormField
                    control={form.control}
                    name="sku"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex gap-2">
                          <FormControl>
                            <Input
                              placeholder={
                                skuFormat === "simple"
                                  ? t("Ex. : ELE-CAB-042")
                                  : t("Ex. : ELE-CABLE-25-0421")
                              }
                              data-testid="input-sku"
                              {...field}
                              readOnly={isEditing}
                              className={`font-mono ${
                                isEditing ? "bg-muted/50 cursor-not-allowed" : "bg-background"
                              }`}
                            />
                          </FormControl>

                          {!isEditing && productName && (
                            <Button
                              type="button"
                              size="icon"
                              variant="outline"
                              onClick={handleRegenerateSKU}
                              title={t("Regenerate SKU")}
                            >
                              <RefreshCw className="h-4 w-4" />
                            </Button>
                          )}

                          {field.value && (
                            <Button
                              type="button"
                              size="icon"
                              variant="outline"
                              onClick={handleCopySKU}
                              title={t("Copier")}
                            >
                              <Copy className="h-4 w-4" />
                            </Button>
                          )}
                        </div>

                        <div className="flex items-center justify-between">
                          <FormDescription>
                            {isEditing
                              ? t("SKU cannot be changed after creation")
                              : skuFormat === "simple"
                                ? t("Format: CAT-NAM-SEQ (Ex. : ELE-CAB-042)")
                                : t("Format: CAT-NAME-VAR-OR-SEQ (Ex. : ELE-CABLE-25-0421)")}
                          </FormDescription>
                          {field.value && (
                            <Badge variant="outline" className="text-xs font-mono">
                              {field.value}
                            </Badge>
                          )}
                        </div>

                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div className="mt-4"><FormField
                    control={form.control}
                    name="barcode"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Code-barres")}</FormLabel>
                        <FormControl>
                          <Input inputMode="numeric" autoComplete="off" placeholder={t("Scannez ou saisissez le code (facultatif)")} data-testid="input-barcode" {...field}
                            onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  /></div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="category"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Catégorie *")}</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value} value={field.value}>
                          <FormControl>
                            <SelectTrigger data-testid="select-category">
                              <SelectValue placeholder={t("Choisir une catégorie")} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            
                            
                            <SelectItem value="electrical">{t("Électricité")}</SelectItem>
<SelectItem value="cables">{t("Fils et câbles")}</SelectItem>
<SelectItem value="lighting">{t("Éclairage")}</SelectItem>
<SelectItem value="plumbing">{t("Plomberie")}</SelectItem>
<SelectItem value="sanitary">{t("Sanitaire")}</SelectItem>
<SelectItem value="tools">{t("Quincaillerie et outillage")}</SelectItem>
<SelectItem value="cement">{t("Ciment")}</SelectItem>
<SelectItem value="steel">{t("Fer à béton")}</SelectItem>
<SelectItem value="construction">{t("Matériaux de construction")}</SelectItem>
<SelectItem value="paint">{t("Peinture")}</SelectItem>
<SelectItem value="adhesives">{t("Colles et mastics")}</SelectItem>
<SelectItem value="other">{t("Divers")}</SelectItem>
                          </SelectContent>
                        </Select>
                        {!isEditing && <FormDescription>{t("Affects SKU generation")}</FormDescription>}
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="unit"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Unité de stock *")}</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value} value={field.value}>
                          <FormControl>
                            <SelectTrigger data-testid="select-unit">
                              <SelectValue placeholder={t("Choisir une unité")} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="kg">{t("Kilogram (kg)")}</SelectItem>
                            <SelectItem value="piece">{t("Pièce")}</SelectItem>
<SelectItem value="metre">{t("Mètre")}</SelectItem>
<SelectItem value="roll">{t("Rouleau")}</SelectItem>
<SelectItem value="carton">{t("Carton")}</SelectItem>
<SelectItem value="set">{t("Ensemble")}</SelectItem>
<SelectItem value="bundle">{t("Botte")}</SelectItem>
<SelectItem value="tube">{t("Tube")}</SelectItem>
<SelectItem value="bucket">{t("Seau")}</SelectItem>
<SelectItem value="tonne">{t("Tonne")}</SelectItem>
                            <SelectItem value="box">{t("Boîte")}</SelectItem>
                            <SelectItem value="bag">{t("Sac")}</SelectItem>
                            <SelectItem value="crate">{t("Crate")}</SelectItem>
                            <SelectItem value="dozen">{t("Dozen")}</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormDescription>{t("L'unité dans laquelle le stock est compté.")}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <details className="rounded-lg border p-3"><summary className="cursor-pointer font-medium text-sm">{t("Conversions et conditionnements (facultatif)")}</summary><Card className="border-dashed mt-3">
                  <CardHeader>
                    <CardTitle className="text-base">{t("Structure du stock")}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <FormField
                        control={form.control}
                        name="subUnitName"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t("Sous-unité")}</FormLabel>
                            <FormControl>
                              <Input placeholder={t("Ex. : pièce")} {...field} />
                            </FormControl>
                            <FormDescription>{t("Optional pack level inside one")} {selectedUnit || 'unit'}.</FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="subUnitsPerUnit"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{subUnitName || t("Sub units")} {t("per")} {selectedUnit || 'unit'}</FormLabel>
                            <FormControl>
                              <Input type="number" min="0" step="0.01" placeholder={t("e.g., 5")} {...field} />
                            </FormControl>
                            <FormDescription>{t("Exemple : 1 carton = 12 pièces.")}</FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="weightUnit"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t("Unité de poids")}</FormLabel>
                            <Select onValueChange={(value) => { field.onChange(value === "none" ? "" : value); if (value === "none") { form.setValue("weightPerUnit", ""); form.setValue("weightPerSubUnit", ""); } }} value={field.value || "none"}>
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder={t("Select weight unit")} />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                <SelectItem value="kg">{t("Kilogram (kg)")}</SelectItem>
                                <SelectItem value="none">{t("Aucune conversion de poids")}</SelectItem>
                                <SelectItem value="g">{t("Gram (g)")}</SelectItem>
                                <SelectItem value="lb">{t("Pound (lb)")}</SelectItem>
                              </SelectContent>
                            </Select>
                            <FormDescription>{t("Optional weight conversion for the base stock unit.")}</FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="weightPerUnit"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{weightUnit || t("Weight")} {t("per")} {selectedUnit || 'unit'}</FormLabel>
                            <FormControl>
                              <Input type="number" min="0" step="0.01" placeholder={t("e.g., 20")} {...field} />
                            </FormControl>
                            <FormDescription>{t("Exemple : 1 sac = 50 kg.")}</FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                    {unitSummary.length > 0 && (
                      <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
                        <p className="font-medium">{t("Conversion summary")}</p>
                        {unitSummary.map((item) => (
                          <p key={item} className="text-muted-foreground">{item}</p>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card></details>

                <FormField
                  control={form.control}
                  name="variety"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Modèle / dimensions")}{!isEditing && skuFormat === "detailed" && (
                          <span className="text-xs text-muted-foreground ml-1">{t("(affects SKU)")}</span>
                        )}
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t("Ex. : 2,5 mm² / modèle 20A")}
                          data-testid="input-variety"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="origin"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Origine")}{!isEditing && skuFormat === "detailed" && (
                          <span className="text-xs text-muted-foreground ml-1">{t("(affects SKU)")}</span>
                        )}
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder={t("e.g., Spain, Morocco")}
                          data-testid="input-origin"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Description")}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t("Product description...")}
                          className="resize-none min-h-[100px]"
                          data-testid="input-description"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </CardContent>
            </Card>

            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">{t("Prix")}</CardTitle>
                </CardHeader>

                <CardContent className="space-y-4">
                  <FormField
                    control={form.control}
                    name="costPrice"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Prix d'achat (FCFA) *")}</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Input
                              type="number"
                              step="0.01"
                              placeholder="0.00"
                              data-testid="input-cost-price"
                              className="pr-12"
                              {...field}
                            />
                            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                              XOF
                            </div>
                          </div>
                        </FormControl>
                        <FormDescription>{t("Coût d’achat par unité de stock.")}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="retailPrice"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Prix de détail (FCFA) *")}</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Input
                              type="number"
                              step="0.01"
                              placeholder="0.00"
                              data-testid="input-retail-price"
                              className="pr-12"
                              {...field}
                              onChange={(event) => {
                                field.onChange(event);
                                syncBasePrice("retailPrice", event.target.value);
                              }}
                            />
                            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                              XOF
                            </div>
                          </div>
                        </FormControl>
                        <FormDescription>{t("Prix de détail par unité de stock.")}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="wholesalePrice"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Prix de gros (FCFA) *")}</FormLabel>
                        <FormControl>
                          <div className="relative">
                            <Input
                              type="number"
                              step="0.01"
                              placeholder="0.00"
                              data-testid="input-wholesale-price"
                              className="pr-12"
                              {...field}
                              onChange={(event) => {
                                field.onChange(event);
                                syncBasePrice("wholesalePrice", event.target.value);
                              }}
                            />
                            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                              XOF
                            </div>
                          </div>
                        </FormControl>
                        <FormDescription>{t("Prix de gros par unité de stock.")}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div className="pt-4">
                    <div className="mb-3 flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <h3 className="font-medium">{t("Unités et tarifs de vente")}</h3>
                        <p className="text-sm text-muted-foreground">{t("Choisissez les unités de vente (pièce, mètre, rouleau, carton). Vérifiez les conversions avant d'enregistrer.")}</p>
                      </div>

                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={generatePricingMethodsFromStructure}
                        >
                          <Sparkles className="mr-1 h-4 w-4" />{t("Générer les unités de vente")}</Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            appendPricingMethod({
                              methodName: "",
                              factor: "1",
                              retailPrice: retailPrice || "",
                              wholesalePrice: wholesalePrice || "",
                              isDefault: false,
                            })
                          }
                        >
                          <Plus className="mr-1 h-4 w-4" />{t("Ajouter une unité de vente")}</Button>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {pricingFields.map((field, index) => (
                        <div key={field.id} className="rounded-lg border p-4 space-y-4">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-medium">{t("Sales Method")} {index + 1}</span>
                            {pricingFields.length > 1 && (
                              <Button aria-label={t("Delete")}
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => removePricingMethod(index)}
                                className="text-destructive"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>

                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                            <FormField
                              control={form.control}
                              name={`pricingMethods.${index}.methodName`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel>{t("Unité de vente")}</FormLabel>
                                  <Select
                                    value={field.value || ""}
                                    onValueChange={(value) => handleMethodSelection(index, value)}
                                  >
                                    <FormControl>
                                      <SelectTrigger>
                                        <SelectValue placeholder={t("Select method from conversion summary")} />
                                      </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                      {methodOptions
                                        .filter((option) => {
                                          const currentValue = field.value;
                                          return option.value === currentValue || !selectedMethodNames.includes(option.value);
                                        })
                                        .map((option) => (
                                          <SelectItem key={option.value} value={option.value}>
                                            {enumLabel(option.label)}
                                          </SelectItem>
                                        ))}
                                    </SelectContent>
                                  </Select>
                                  <FormDescription>
                                    {t("Methods come from the product conversion setup automatically.")}
                                  </FormDescription>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />

                            <FormField
                              control={form.control}
                              name={`pricingMethods.${index}.retailPrice`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel>{t("Prix de détail")}</FormLabel>
                                  <FormControl>
                                    <Input type="number" step="0.01" placeholder="0.00" {...field}
                                      onChange={(event) => {
                                        field.onChange(event);
                                        if (isBaseMethod(watchedPricingMethods[index]?.methodName)) {
                                          form.setValue("retailPrice", event.target.value, { shouldDirty: true, shouldValidate: true });
                                        }
                                      }}
                                    />
                                  </FormControl>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />

                            <FormField
                              control={form.control}
                              name={`pricingMethods.${index}.wholesalePrice`}
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel>{t("Prix de gros")}</FormLabel>
                                  <FormControl>
                                    <Input type="number" step="0.01" placeholder="0.00" {...field}
                                      onChange={(event) => {
                                        field.onChange(event);
                                        if (isBaseMethod(watchedPricingMethods[index]?.methodName)) {
                                          form.setValue("wholesalePrice", event.target.value, { shouldDirty: true, shouldValidate: true });
                                        }
                                      }}
                                    />
                                  </FormControl>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />
                          </div>

                          <FormField
                            control={form.control}
                            name={`pricingMethods.${index}.isDefault`}
                            render={({ field }) => (
                              <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                                <div className="space-y-0.5">
                                  <FormLabel className="text-sm font-medium">{t("Unité par défaut")}</FormLabel>
                                  <p className="text-xs text-muted-foreground">
                                    {t("Cette unité sera sélectionnée en premier lors d’une vente.")}
                                  </p>
                                </div>
                                <FormControl>
                                  <input
                                    type="checkbox"
                                    checked={!!field.value}
                                    onChange={(e) => {
                                      const checked = e.target.checked;
                                      const methods = form.getValues("pricingMethods").map((method, i) => ({
                                        ...method,
                                        isDefault: i === index ? checked : false,
                                      }));
                                      form.setValue("pricingMethods", methods, {
                                        shouldDirty: true,
                                        shouldValidate: true,
                                      });
                                    }}
                                    className="h-4 w-4"
                                  />
                                </FormControl>
                              </FormItem>
                            )}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">{t("Paramètres de stock")}</CardTitle>
                </CardHeader>

                <CardContent className="space-y-4">
                  <FormField
                    control={form.control}
                    name="lowStockThreshold"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Seuil d'alerte *")}</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            placeholder="10"
                            data-testid="input-low-stock"
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>
                          {t("Alert when stock falls below this level")}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField control={form.control} name="publicVisible" render={({field})=><FormItem><label className="flex gap-3 items-start rounded-lg border p-3 cursor-pointer"><input type="checkbox" checked={field.value} onChange={e=>field.onChange(e.target.checked)} className="mt-1 h-4 w-4"/><span><b className="text-sm">{t("Visible dans la boutique en ligne")}</b><span className="block text-xs text-muted-foreground">{t("Le produit reste disponible dans le POS même s’il est masqué du catalogue public.")}</span></span></label></FormItem>}/>
                  <FormField
                    control={form.control}
                    name="imageUrl"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Photo du produit")}</FormLabel>
                        <ImageUploader
                          value={field.value}
                          onChange={field.onChange}
                          onBusyChange={setImageUploading}
                          disabled={!canEditProducts || isPending}
                        />
                        <FormControl>
                          <Input
                            placeholder={t("Ou collez une URL d’image…")}
                            disabled={imageUploading || isPending}
                            data-testid="input-image-url"
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>{t("Upload an image or paste a URL")}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </CardContent>
              </Card>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div className="text-sm text-muted-foreground">
              {!isEditing ? (
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4" />
                  {t("Use the suggested SKU or enter your own before saving.")}
                </div>
              ) : (
                "SKU cannot be modified after creation"
              )}
            </div>

            <div className="flex items-center gap-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setLocation("/products")}
                disabled={isPending}
              >{t("Annuler")}</Button>

              <Button type="submit" disabled={!canEditProducts || isPending || imageUploading} data-testid="button-submit-product">
                {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isEditing ? t("Update Product") : t("Create Product")}
              </Button>
            </div>
          </div>
        </form>
      </Form>
    </div>
  );
}