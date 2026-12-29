import { useAuth } from "@/lib/auth-context";
import { language as uiLanguage } from "@/lib/language";
import { t } from "@/lib/language";
import { useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, Loader2 } from "lucide-react";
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
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { Customer } from "@shared/schema";

const customerFormSchema = z.object({
  name: z.string().min(1, t("Customer name is required")),
  type: z.enum(["retail", "wholesale", "restaurant", "hotel", "other"]),
  contactPerson: z.string().optional(),
  email: z.string().email(t("Invalid email address")).optional().or(z.literal("")),
  phone: z.string().min(1, t("Phone number is required")),
  address: z.string().optional(),
  creditLimit: z.string().optional(),
  notes: z.string().optional(),
});

type CustomerFormData = z.infer<typeof customerFormSchema>;

export default function CustomerFormPage() {
  const [, setLocation] = useLocation();
  const params = useParams<{ id?: string }>();
  const isEditing = params.id && params.id !== "new";
  const { toast } = useToast();
  const { isAdmin } = useAuth();

  const { data: customer, isLoading: isLoadingCustomer, isError: customerMissing } = useQuery<Customer>({
    queryKey: ["/api/customers", params.id],
    enabled: !!isEditing,
  });

  const form = useForm<CustomerFormData>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: {
      name: "",
      type: "retail",
      contactPerson: "",
      email: "",
      phone: "",
      address: "",
      creditLimit: "0",
      notes: "",
    },
  });

  useEffect(() => {
    if (customer) {
      form.reset({
        name: customer.name,
        type: customer.type,
        contactPerson: customer.contactPerson || "",
        email: customer.email || "",
        phone: customer.phone,
        address: customer.address || "",
        creditLimit: customer.creditLimit || "0",
        notes: customer.notes || "",
      });
    }
  }, [customer, form]);

  const createMutation = useMutation({
    mutationFn: async (data: CustomerFormData) => {
      const res = await apiRequest("POST", "/api/customers", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/customers"] });
      toast({ title: t("Customer created successfully") });
      setLocation("/customers");
    },
    onError: (error: any) => {
      if (error.code === "DUPLICATE_PHONE") {
        form.setError("phone", {message:uiLanguage === "fr" ? "Ce numéro appartient déjà à un client de cette boutique." : "A customer at this branch already uses this number."}, {shouldFocus:true});
        return;
      }
      toast({
        variant: "destructive",
        title: t("Failed to create customer"),
        description: error.message,
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (data: CustomerFormData) => {
      const res = await apiRequest("PATCH", `/api/customers/${params.id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/customers"] });
      toast({ title: t("Customer updated successfully") });
      setLocation("/customers");
    },
    onError: (error: any) => {
      if (error.code === "DUPLICATE_PHONE") {
        form.setError("phone", {message:uiLanguage === "fr" ? "Ce numéro appartient déjà à un client de cette boutique." : "A customer at this branch already uses this number."}, {shouldFocus:true});
        return;
      }
      toast({
        variant: "destructive",
        title: t("Failed to update customer"),
        description: error.message,
      });
    },
  });

  const onSubmit = (data: CustomerFormData) => {
    if (isEditing) {
      updateMutation.mutate(data);
    } else {
      createMutation.mutate(data);
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  if (isEditing && customerMissing) return (
    <div className="space-y-4" role="alert">
      <p>{t("Customer not found or unavailable.")}</p>
      <Button variant="outline" onClick={() => setLocation("/customers")}>{t("Back")}</Button>
    </div>
  );

  if (isEditing && isLoadingCustomer) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button aria-label={t("Back")}
          variant="ghost"
          size="icon"
          onClick={() => setLocation("/customers")}
          data-testid="button-back"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {isEditing ? t("Edit Customer") : t("Add New Customer")}
          </h1>
          <p className="text-muted-foreground">
            {isEditing ? t("Update customer information") : t("Register a new customer")}
          </p>
        </div>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">{t("Informations du client")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Nom du client ou de l'entreprise")}</FormLabel>
                      <FormControl>
                        <Input placeholder={t("Ex. : Entreprise de construction")} data-testid="input-customer-name" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="type"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Type de client")}</FormLabel>
                      <Select onValueChange={field.onChange} defaultValue={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-customer-type">
                            <SelectValue placeholder={t("Choisir le type")} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="retail">{t("Détail")}</SelectItem>
                          <SelectItem value="wholesale">{t("Gros")}</SelectItem>
                          <SelectItem value="restaurant">{t("Restaurant")}</SelectItem>
                          <SelectItem value="hotel">{t("Hotel")}</SelectItem>
                          <SelectItem value="other">{t("Autre")}</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormDescription>
                        {t("Determines pricing: wholesale customers get wholesale prices")}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="contactPerson"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Contact Person (Optional)")}</FormLabel>
                      <FormControl>
                        <Input placeholder={t("Main contact name")} data-testid="input-contact-person" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">{t("Coordonnées")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <FormField
                  control={form.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Numéro de téléphone")}</FormLabel>
                      <FormControl>
                        <Input type="tel" placeholder="77 123 45 67" data-testid="input-phone" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Email (Optional)")}</FormLabel>
                      <FormControl>
                        <Input type="email" placeholder="customer@example.com" data-testid="input-email" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="address"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Address (Optional)")}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t("Business address...")}
                          className="resize-none"
                          data-testid="input-address"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-lg">{t("Additional Settings")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="creditLimit"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Limite de crédit (FCFA)")}</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.01"
                            placeholder="0.00"
                            data-testid="input-credit-limit"
                            disabled={!isAdmin}
                            {...field}
                          />
                        </FormControl>
                        <FormDescription>{isAdmin ? t("Montant maximum de crédit autorisé") : t("Réservé à l’administrateur")}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Notes (facultatif)")}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t("Additional notes about this customer...")}
                          className="resize-none"
                          data-testid="input-notes"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </CardContent>
            </Card>
          </div>

          <div className="flex items-center justify-end gap-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setLocation("/customers")}
              disabled={isPending}
            >{t("Annuler")}</Button>
            <Button type="submit" disabled={isPending} data-testid="button-submit-customer">
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isEditing ? t("Update Customer") : t("Create Customer")}
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
}
